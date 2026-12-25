// Is the NFT update done, and done right? Reads Monad, the treasury's waiting list, the site's record and every
// file on the live site, in about a minute. It signs, sends and changes nothing. Run it before the signatures
// to see that everything is ready, and after them for the proof.
//   node --import ./scripts/test-hooks.mjs scripts/nft-verify.mjs
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { isDeepStrictEqual } from "node:util";

const { createPublicClient, http, isAddressEqual, parseAbi, parseEventLogs } = await import("viem");
const { CHAIN, NFT_ADDRESS, RPC_URL } = await import("@/lib/config");
const { detailsOf } = await import("@/lib/nft/details");
const { FIRST_BASE, FOUNDERS, FOUNDER_STYLE, IDS, MEDIA, NFT_BASE, NFT_HOST, smallOf, traitOf } = await import("@/lib/nft/media");
const { planned, readUpdate } = await import("@/lib/nft/update");
const { noteUpdate } = await import("@/lib/server/nftUpdates");
const { nftAbi } = await import("@/lib/treasury/abi");
const { findLaunch, readTreasury } = await import("@/lib/treasury/discover");
const { safeTxSigner } = await import("@/lib/treasury/safe");
const { fromWire } = await import("@/lib/treasury/wire");

// both can point at a private copy, to try this script out
const SITE = process.env.SITE ?? NFT_HOST;
const chain = createPublicClient({ chain: CHAIN, transport: http(process.env.MONAD_RPC ?? RPC_URL, { timeout: 30_000, retryCount: 5 }) });

/** how many files are asked for at once */
const AT_ONCE = 16;
const TYPES = { ".webp": "image/webp", ".mp4": "video/mp4", ".png": "image/png", ".jpg": "image/jpeg" };
const TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"]);

let wrong = 0;
/** one part of the check. It is printed once it is finished; an answer that never came counts as wrong. */
async function part(title, look) {
  const lines = [`\n${title}`];
  const line = (mark) => (text) => lines.push(`  ${mark}  ${text}`);
  const bad = (text) => (wrong++, line("!!")(text));
  await look({ ok: line("ok"), note: line(".."), bad }).catch((e) => bad(`This part couldn't be read: ${e.shortMessage ?? e.message}`));
  return () => console.log(lines.join("\n"));
}

/** something from the site, with a second try when the line drops */
async function ask(path, init) {
  const go = () => fetch(SITE + path, { redirect: "manual", ...init, signal: AbortSignal.timeout(30_000) });
  return go().catch(go);
}
async function json(path) {
  const r = await ask(path);
  if (!r.ok) throw new Error(`${path} answers ${r.status}`);
  return r.json();
}
const list = (ids) => ids.map((id) => `#${id}`).join(", ");
const some = (all) => all.slice(0, 5).join("; ") + (all.length > 5 ? `; and ${all.length - 5} more` : "");

// ------------------------------------------------------------------------------------ the live site's files

const md5 = (data) => createHash("md5").update(data).digest("hex");

/** null when the site sends the very file that lies in this folder */
async function fileTrouble(path) {
  const r = await ask(path, { method: "HEAD" });
  if (!r.ok) return `${path} answers ${r.status}`;
  if (r.headers.get("content-type") !== TYPES[extname(path)]) return `${path} is sent as ${r.headers.get("content-type")}`;
  // the live site's tag for a file is its md5; another server has to send the file itself
  const tag = r.headers.get("etag")?.replace(/^W\/|"/g, "") ?? "";
  const there = /^[0-9a-f]{32}$/.test(tag) ? tag : md5(Buffer.from(await (await ask(path)).arrayBuffer()));
  return there === md5(await readFile(`public${path}`)) ? null : `${path} is not the file in this folder`;
}

/** null when the site gives out the details this folder has */
async function detailsTrouble(path, here) {
  const r = await ask(path);
  if (!r.ok) return `${path} answers ${r.status}`;
  return isDeepStrictEqual(await r.json(), here) ? null : `${path} has other details than this folder`;
}

const files = part("The files on the site", async ({ ok, bad }) => {
  const paths = IDS.flatMap((id) => {
    const d = detailsOf(id);
    return [d.image.slice(NFT_HOST.length), smallOf(d), ...(d.animation_url ? [d.animation_url.slice(NFT_HOST.length)] : [])];
  });
  const extra = ["collection-logo.png", "collection-banner-wide.jpg", "collection-banner-phone.jpg"].map((f) => `${MEDIA}/${f}`);
  const jobs = [
    () => detailsTrouble("/nft/all", IDS.map(detailsOf)),
    ...IDS.map((id) => () => detailsTrouble(`/nft/${id}`, detailsOf(id))),
    ...[...paths, ...extra].map((path) => () => fileTrouble(path)),
  ];
  const of = jobs.length;
  const troubles = [];
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const trouble = await job().catch((e) => `no answer: ${e.message}`);
      if (trouble) troubles.push(trouble);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  if (troubles.length) bad(`${troubles.length} of ${of} answers don't fit: ${some(troubles)}.`);
  else ok(`All ${IDS.length} have their details, picture, small picture and video there: ${paths.length} files, each the very one in this folder. The logo and both banners too.`);
});

// ------------------------------------------------------------------------------------------- the chain

let launch, state, treasury, uris, owners;
let done = false;
const isTreasury = (a) => isAddressEqual(a, treasury);

/** one answer for each NFT, all from the same block; Monad's server refuses bigger pieces */
async function each(functionName, blockNumber) {
  const out = [];
  for (let i = 0; i < IDS.length; i += 100) {
    const contracts = IDS.slice(i, i + 100).map((id) => ({ address: NFT_ADDRESS, abi: nftAbi, functionName, args: [BigInt(id)] }));
    out.push(...(await chain.multicall({ allowFailure: false, batchSize: 0, blockNumber, contracts })));
  }
  return out;
}

(
  await part("The NFT contract on Monad", async ({ ok, note, bad }) => {
    launch = await findLaunch(chain);
    if (!launch) return bad("The treasury doesn't own the NFT contract, so nothing here can be checked.");
    treasury = launch.treasury;
    const blockNumber = await chain.getBlockNumber();
    [state, uris, owners] = await Promise.all([readTreasury(chain, launch), each("tokenURI", blockNumber), each("ownerOf", blockNumber)]);
    ok(`Read at block ${blockNumber}. The treasury ${treasury} owns the contract and needs ${state.threshold} signatures.`);
    const at = (base) => IDS.filter((id) => uris[id - 1] === base + id).length;
    const [fresh, first] = [at(NFT_BASE), at(FIRST_BASE)];
    done = IDS.length === 421 && fresh === IDS.length;
    if (done) ok(`All ${fresh} NFTs show the new artwork: ${NFT_BASE}<number>, each one read by itself.`);
    else if (first === IDS.length) note(`All ${first} NFTs still show their first artwork.`);
    else bad(`${fresh} NFTs show the new artwork, ${first} the first one, ${IDS.length - fresh - first} something else.`);
    const kept = FOUNDERS.filter((id) => isTreasury(owners[id - 1]));
    note(`The treasury holds ${owners.filter(isTreasury).length} NFTs${kept.length ? `, the founder ${kept.length === 1 ? "gift" : "gifts"} ${list(kept)} among them` : ""}.`);
    for (const id of FOUNDERS) if (!kept.includes(id)) ok(`Founder gift #${id} belongs to ${owners[id - 1]}.`);
    const styled = IDS.filter((id) => traitOf(detailsOf(id), "Edition") === FOUNDER_STYLE);
    const away = styled.filter((id) => !isAddressEqual(owners[id - 1], state.mainWallet));
    if (away.length) note(`Made in the founder style for the main wallet, but not with it now: ${list(away)}.`);
    else ok(`The main wallet holds ${list(styled)}, the ones in the founder style.`);
  })
)();

// ------------------------------------------------------------------------------- signatures and the record

const nameOf = (a) => {
  const known = [[state.mainWallet, "the main wallet"], [launch.settings.secondKey, "the second key"], [launch.settings.backupKey, "the backup key"]];
  return known.find(([k]) => isAddressEqual(k, a))?.[1] ?? a;
};
const what = (u) => [...(u.base ? [u.base === NFT_BASE ? "the new artwork" : `the artwork at ${u.base}`] : []), ...u.moves.map((m) => `#${m.id} to ${m.to}`)].join(", ");

const signing = part("Signatures", async ({ ok, note, bad }) => {
  const [{ waiting }, { open }] = await Promise.all([json(`/api/treasury/txs?launcher=${launch.launcher}`), json("/api/treasury/nfts")]);
  if (open) ok("The page lets the signers sign: the site gives out the new details.");
  else bad("The page doesn't let anybody sign: the site couldn't read its own new details.");
  const listed = waiting.map((p) => ({ ...p, tx: fromWire(p.tx) })).filter((p) => p.tx && p.tx.nonce >= state.nonce);
  const { next, copies } = planned(uris[0].slice(0, -1), listed, treasury, IDS.filter((id) => isTreasury(owners[id - 1])));
  for (const p of listed) {
    const { tx } = p;
    const update = readUpdate(tx, treasury);
    if (!update) continue;
    const who = await Promise.all(p.signatures.map(async (s) => nameOf(await safeTxSigner(treasury, tx, s.signature))));
    note(`Treasury transaction #${tx.nonce} is waiting: ${what(update)}. Signed by ${who.join(" and ") || "nobody yet"}.${copies.includes(p) ? " It is a copy and isn't needed: take it off the list on the page." : ""}`);
  }
  if (!next) note(`No change to the NFTs is waiting for a signature. The treasury's next transaction is #${state.nonce}.`);
});

const record = part("What was changed", async ({ ok, note, bad }) => {
  const { updates } = await json("/api/treasury/nfts");
  if (!updates.length && !done) note("Nothing yet.");
  if (done && !updates.some((u) => u.base === NFT_BASE)) bad("The record misses the new artwork. Put the transaction's hash into “Is a change missing?” on the page.");
  for (const u of updates) {
    // read back from the chain the way the site does it, then held against the NFTs that really moved in it
    const [again, receipt] = await Promise.all([noteUpdate(treasury, u.hash, chain), chain.getTransactionReceipt({ hash: u.hash })]);
    const moved = parseEventLogs({ abi: TRANSFER, logs: receipt.logs.filter((l) => isAddressEqual(l.address, NFT_ADDRESS)) }).map((l) => l.args);
    const exact = moved.length === u.moves.length && u.moves.every((m) => moved.some((t) => Number(t.tokenId) === m.id && isTreasury(t.from) && isAddressEqual(t.to, m.to)));
    if (isDeepStrictEqual(again, u) && exact) ok(`${new Date(u.at).toISOString().slice(0, 16).replace("T", " ")} UTC: ${what(u)}. The chain says the same, and no other NFT moved. ${u.hash}`);
    else bad(`The record of ${u.hash} says ${what(u)}, the chain says something else.`);
    for (const m of u.moves) if (!isAddressEqual(owners[m.id - 1], m.to)) note(`#${m.id} has moved on since, to ${owners[m.id - 1]}.`);
  }
});

const shown = part("Pictures around the site", async ({ ok, note, bad }) => {
  const [front, face] = await Promise.all([ask("/").then((r) => r.text()), ask("/api/face?id=1", { method: "HEAD" })]);
  const page = front.replaceAll("%2F", "/");
  const [fresh, first] = [page.includes(`${MEDIA}/`), page.includes("/media/nft/simp-")];
  if (fresh === first) bad("The front page's portraits weren't found.");
  else if (fresh === done) ok(`The front page shows the ${done ? "new" : "first"} portraits.`);
  else note(done ? "The front page still shows the old portraits. It looks again every ten minutes." : "The front page shows the new portraits already.");
  if (!done) return;
  if (face.headers.get("location")?.endsWith(detailsOf(1).image.slice(NFT_HOST.length))) ok("The small faces next to players are the new ones.");
  else note("The small faces next to players can stay the old ones for about a day: kept copies have to run out first.");
});

for (const p of [signing, record, shown, files]) (await p)();

console.log(
  wrong
    ? `\n${wrong} ${wrong === 1 ? "thing doesn't" : "things don't"} fit: see the ${wrong === 1 ? "line" : "lines"} with !! above.`
    : done
      ? "\nDONE. All 421 NFTs show the new artwork on Monad, and everything fits."
      : `\nNOT DONE YET. Everything on the site is ready. The change itself needs the treasury's signatures at ${NFT_HOST}/treasury/nfts`,
);
process.exitCode = wrong ? 1 : 0;
