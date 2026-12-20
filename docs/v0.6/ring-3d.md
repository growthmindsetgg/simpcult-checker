# v0.6 ring-3d: Moncock pit, Molandak Derby, shared crowds

What changed in the 3D scenes owned by ring-3d (`src/games/arena/ui/three/moncock/**`,
`molandak/**`, `crowd/**`), and where every new value lives. Visual only: no timeline, script,
plan or fairness code was touched. The Moncock and Chog golden/pin hashes for cues and frames are
unchanged.

All prints are drawn on canvases with `src/lib/brand/marks.ts` (`drawMonadMark`, `drawTextPrint`,
`HEART_PATH`). The MONAD mark is still the placeholder badge. When the official logo is drawn in
`marks.ts`, every tee, rope sleeve, banner and corner pad below picks it up with no other change.
No images are downloaded.

## 1. Audience tees (all three crowds)

Owner brief: "Audience members wear Monad, Chog, Simp Cult, Crashmarket, or Nad.fun t-shirts."

- `crowd/tees.ts` (new) holds the tee table, the seat-to-tee draw and the atlas painter.
- `crowd/crowd.ts`: the shader samples one shared atlas on the chest.
- Covers the Chog arena (`chog/set.ts`), the Moncock pit and the Derby stands with no change to
  their call sites. `CrowdOpts.tees` is optional.

| Value | Where | Meaning |
|---|---|---|
| `TEE_CELLS` | tees.ts | 8 tees, in atlas order: brand, shirt colour, weight. Each brand totals 20%. MONAD, CHOG and SIMP CULT come on a dark and a light shirt. |
| `TEE_SHARE` = 1 | tees.ts | Share of each crowd in a printed tee (everyone). `CrowdOpts.tees` overrides it per crowd. |
| `TEE_SHADE` = [0.82, 1.08] | tees.ts | Per-seat shade on the shirt. The print is shaded the same, so the chest box has no seam. |
| `TEE_ATLAS` = 4 x 2 cells of 128 px | tees.ts | 512 x 256 sRGB canvas texture, mipmapped, shared by every crowd and refcounted (`acquireTeeAtlas`). |
| `TEE_BOX` = x -0.105, w 0.21, y 0.53, h 0.2 | tees.ts | The print box on the figure's chest, in rest-pose figure units. |
| `TEE_SALT` | tees.ts | The tee PRNG stream is separate from the seat stream, so species, flags, phones and reaction thresholds are exactly as in v0.5. |

The tees and their prints:

| Brand | Print | Shirts |
|---|---|---|
| MONAD | placeholder badge | `#1c1238` ink, `#e9e5f0` white |
| CHOG | "CHOG" | `#5b3ea6` violet, `#17131c` black (violet ink) |
| SIMP CULT | house heart over "SIMP CULT" | `#18101c` black (pink heart), `#e0418e` pink (white heart) |
| CRASHMARKET | "CRASH" / "MARKET" on two lines | `#b8282d` (placeholder) |
| NAD.FUN | "NAD." / "FUN" on two lines | `#1f8f7a` (placeholder) |

The Crashmarket and Nad.fun shirt colours are house placeholders; the repo has no brand colours
for them yet. Change them in `TEE_CELLS`.

How it works:

- The chest UV is a planar projection of the figure's rest-pose position, computed in the vertex
  shader before any posing, so the print rides every lean, bounce and sit.
- The cell index is a per-instance attribute (`aTee`). The fragment rounds it before use; an
  unrounded 4.0 flickered between cells and mip levels and showed as speckle.
- Cost: one extra instanced attribute and one texture sample per crowd fragment. Still one
  instanced draw per crowd.
- Reduced motion is unaffected: the prints don't move on their own.

Where it reads (checked in stills, 1009 x 768 desktop):

- Moncock wide shot: CHOG, NAD. FUN, CRASH MARKET, MONAD badges and hearts are legible on the
  rail rows.
- Moncock face close-up: every print is crisp.
- Chog arena: legible in the ring shots.
- Derby: legible on the rail crowd in the gate and winner shots. In the high race shots it reads
  as colour only.

## 2. SIMPCULT headbands (everyone you can bet on in these two games)

Owner brief: "Every character that users can bet on must wear a headband that mentions Simpcult.
Same applies to Moncock fighters."

### Moncock fighters

Files: `moncock/rooster.ts` (`headbandGeometry`, `BAND`) and `moncock/textures.ts`
(`headbandTexture`, `HEADBAND_TEMPLE`).

- The band is a white terry band with Simp-pink edges at the brow line. It sits a touch higher at
  the forehead than at the back (`BAND.tilt` 0.0275) and stands `BAND.out` 0.014 off the feathers,
  with its edges rolled in. The brows sit on it; the comb rises just above it.
- It is printed SIMPCULT (40 px on the 64 px band) three times: centred on each temple at
  `0.5 ± HEADBAND_TEMPLE`, i.e. ±80°, and on the back of the head. The house heart sits between the brows. The main cameras see
  each fighter ~65° off its front, because they stand side-on, turned ~25° to the camera.
- One texture (1024 x 64) is shared by both fighters. Each fighter gets its own `shine` material,
  so the band takes that fighter's pick rim and hit flash.
- The band is never mirrored. It is symmetric, unlike the one-sided accessories, which the
  left-hand fighter wears mirrored.
- Ember's look accessory `headband` is now only an accent-coloured knot and two tails at the back
  of the SIMPCULT band. Its old plain torus band is gone. `looks.ts` is unchanged.
  - Checked from behind: the knot sits on the band and the tails hang from it.
  - On Ember the knot covers the middle of the back copy, as a real tie would.
- Saber's eyepatch strap is scaled 6% larger so it rides over the band where they cross.
  - Checked on both sides (side 0 is mirrored): the strap lies on top of the band.

Where it reads:

- Desktop: crisp in the face close-ups (`?mcam=face0` / `face1`) and the punch, two-shot, hero
  and replay shots. In the desktop wide shot (1024 x 768) SIMPCULT is small but legible.
- Mobile (375 wide): the wide shot shows only a white band; the word reads in the close shots.

### Derby runners (all ten, one texture)

Files: `molandak/character.ts` (`capBandGeometry`, `CAP_BAND`), `molandak/textures.ts`
(`capBandTexture`, `CAP_BAND_COPIES`) and `molandak/Racers.tsx`.

- A band runs round the jockey cap's crown, from the rim up `CAP_BAND.top` (0.52 rad of
  latitude), standing `CAP_BAND.out` (×1.035) proud. It uses the cap's own transform, so it tips
  forward with the cap.
- It stays inside the quills' 0.112 cap clearance (tested), so no quill spears it.
- SIMPCULT is printed on both flanks (u 0.25 / 0.75) and over the peak (u 0.5), with the heart at
  the back. u runs clockwise from above, so every copy reads left to right.
- One InstancedMesh for the whole field, one texture, one material: +1 draw call. Its matrices
  follow each body like the saddle cloths, and `count` = field size.
- The saddle cloths also print SIMPCULT along each hem, turned like the lane number so it reads
  left to right from either side (`clothAtlas`). The hem strip widened from 22 to 26 px to carry
  it. Lane numbers are unchanged.

Where it reads:

- The cap band is legible in the winner close-up (checked with a full field of 10).
- In the head-on home-straight shot it is barely legible.
- In the gate shot and the high and side race shots, the cap band and hem print are a few pixels
  tall and read as white trim.
- The hem print was checked with a probe camera on both flanks: it reads SIMPCULT upright, left
  to right, on each side. No broadcast shot holds a flank that close.

## 3. MONAD x SIMPCULT on the Moncock ring

Owner brief: "On the ring strings/ropes, clearly write 'Monad x Simpcult'."

The pit has brass rails, not ropes. It stays professional-boxing styled and gains the boxing
dressing below. Files: `moncock/pit.ts` (`BRANDING`, `sleeveGeometry`, `bannerGeometry`,
`padGeometry`) and `moncock/textures.ts` (`lockupTexture`, `padTexture`).

- **Rope sleeves**: a padded vinyl sleeve on the top rail of all 8 sides, `BRANDING.sleeve`.
  - Size: 1.2 m long, radius 0.04, tapering to 0.029 at the ends (the brass tube is 0.026).
  - The 1024 x 256 lockup wraps round the tube: the upright row faces out of the pit and the
    turned row faces in, so both sides read the right way up.
  - Content: the MONAD mark, a bold white "x" near the name's size, the heart and SIMPCULT in
    white.
  - One InstancedMesh.
- **Apron banners**: a 1.36 x 0.17 banner (the lockup row's 8:1 aspect) on every wall panel's
  inner face, plus the outer face of the three camera-side panels. `BRANDING.banner`.
  - The banner stands 4 mm off the velvet.
  - The gold studs moved from three per panel to two, flanking the banner.
  - One merged mesh.
- **Corner pads**: a padded cover round each corner post between the cap rail and the top rail,
  `BRANDING.pad` (r 0.062, y 0.455 to 0.625).
  - The mark faces the pit; posts alternate the MONAD mark and the heart over SIMPCULT.
  - Caps close the pad round the post. One merged mesh.
- Two textures (1024 x 256, 512 x 128). The near rail's sleeve occludes slightly more of the
  fighters' feet than the bare brass did in the low punch and replay shots; the bodies stay clear.

Measured cost with `?mcalls=1` (desktop wide shot, all passes):

- 133 draw calls with the new meshes, 126 with them hidden: +7 in all.
  - Rope sleeves, banners and pads: one each.
  - Headbands: one per fighter, plus a shadow pass each.
- +5.8k triangles.

The Derby cap band adds one instanced draw. It was counted by construction, not measured.

Where it reads: MONAD x SIMPCULT is legible on the side and near sleeves and on the wall banners
in the wide, punch, replay and hero shots. The corner pads read in the close and replay shots.

## Tests

`src/games/arena/__tests__/ring3d-brand.test.ts` checks:

- The tee mix: each brand 20%, deterministic per seed, all five brands in every crowd, the share
  honoured, and a smaller tier's crowd is a prefix of the full one.
- The headband stands off the head, the forehead is at u 0.5, and the temple copies sit where the
  cameras look.
- The cap band stays inside the quill clearance and reads left to right on both flanks and over
  the peak.
