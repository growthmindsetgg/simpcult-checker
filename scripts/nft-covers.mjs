/** Draws the closed curtain the founders' three NFTs show until each founder has said yes to their picture. */
import fs from "node:fs";
import sharp from "sharp";
import { SIMP_EYES as E } from "../src/lib/brand/marks.ts";

const OUT = "public/nft/v1";
const N = 14; // folds
const fold = 1000 / N;
const folds = Array.from({ length: N }, (_, i) => {
  const x = i * fold;
  const sway = Math.sin(i * 1.7) * 10;
  return `<path d="M${x} 0 C${x + sway} 330 ${x - sway} 660 ${x + sway * 0.6} 1000 L${x + fold + 1 + sway * 0.6} 1000 C${x + fold + 1 - sway} 660 ${x + fold + 1 + sway} 330 ${x + fold + 1} 0 Z" fill="url(#f${i % 2})"/>`;
}).join("");
const scallops = Array.from({ length: 5 }, (_, i) => `<path d="M${i * 200} 0 H${i * 200 + 200} V92 Q${i * 200 + 100} 196 ${i * 200} 92 Z" fill="url(#v)" stroke="#fff0b8" stroke-opacity=".55" stroke-width="5"/>`).join("");
const pupil = ([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#140a22"/>`;
const eyes = (x, y, w) => `<g transform="translate(${x} ${y}) scale(${w / E.box[2]}) translate(${-E.box[0]} ${-E.box[1]})">
  <g fill="#140a22"><path d="${E.lashes}"/></g><path d="${E.brow}" fill="none" stroke="#140a22" stroke-width="${E.browW}" stroke-linecap="round"/>
  <g fill="#fff" stroke="#140a22" stroke-width="${E.line}"><path d="${E.her}"/><path d="${E.his}"/></g>${pupil(E.herPupil)}${pupil(E.hisPupil)}</g>`;
const picture = (id) => `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000">
<defs>
  <linearGradient id="f0"><stop offset="0" stop-color="#8a5a0c"/><stop offset=".45" stop-color="#ffd84f"/><stop offset="1" stop-color="#a86a10"/></linearGradient>
  <linearGradient id="f1"><stop offset="0" stop-color="#9a6210"/><stop offset=".55" stop-color="#f3bd38"/><stop offset="1" stop-color="#7c4c08"/></linearGradient>
  <linearGradient id="v" x2="0" y2="1"><stop offset="0" stop-color="#6a14c8"/><stop offset="1" stop-color="#a63bff"/></linearGradient>
  <radialGradient id="s" cx=".5" cy=".47" r=".62"><stop offset="0" stop-color="#fff7d0" stop-opacity=".55"/><stop offset=".55" stop-color="#ffcf4a" stop-opacity=".08"/><stop offset="1" stop-color="#1c0838" stop-opacity=".72"/></radialGradient>
  <radialGradient id="m" cx=".38" cy=".3" r=".85"><stop offset="0" stop-color="#c06bff"/><stop offset="1" stop-color="#6a0fd6"/></radialGradient>
  <linearGradient id="r" x2="1" y2="1"><stop offset="0" stop-color="#fff3b0"/><stop offset=".5" stop-color="#d79a1c"/><stop offset="1" stop-color="#ffe27a"/></linearGradient>
  <filter id="d" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="16" stdDeviation="20" flood-color="#2a0a4a" flood-opacity=".55"/></filter>
</defs>
<rect width="1000" height="1000" fill="#d79a1c"/>${folds}<rect width="1000" height="1000" fill="url(#s)"/>
<g filter="url(#d)">${scallops}</g>
<g filter="url(#d)"><circle cx="500" cy="505" r="252" fill="url(#m)" stroke="url(#r)" stroke-width="26"/></g>
${eyes(338, 398, 324)}
<g filter="url(#d)"><rect x="352" y="812" width="296" height="92" rx="46" fill="#1a0830" stroke="url(#r)" stroke-width="8"/></g>
<text x="500" y="877" text-anchor="middle" font-family="Georgia, serif" font-weight="700" font-size="54" fill="#ffe9a3">No. ${id}</text>
</svg>`;
for (const id of [1, 2, 3]) {
  const png = await sharp(Buffer.from(picture(id))).png().toBuffer();
  await sharp(png).webp({ quality: 86, effort: 6 }).toFile(`${OUT}/cover-${id}.webp`);
  await sharp(png).resize(320).webp({ quality: 78, effort: 6 }).toFile(`${OUT}/s/cover-${id}.webp`);
}
fs.accessSync(`${OUT}/cover-3.webp`);
console.log("3 covers");
