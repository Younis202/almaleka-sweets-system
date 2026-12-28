# 11 — Brand identity extraction: حلواني الملكة (facebook.com/almalekagroup)

Date: 2026-12-27. Method + limits first, then evidence. Nothing below is invented:
every factual claim carries an evidence URL; palette hexes are explicitly marked
as design translations, NOT pixel samples (see §2).

## 0. Access route and limits (verified)

- Read `/opt/hatch/connectors/facebook_cli/CONNECTOR.md` and
  `references/pages.md` + `references/profile.md`.
- `facebook-cli profile info --profile-id 'almalekagroup'` →
  `{"connection_required":true}` / "facebook connector is not connected;
  reconnect required". So no structured profile/timeline/pages read was
  possible. `pages` commands would in any case only cover Pages the user
  manages, which this is not evidenced to be.
- Fallback used: `social.search` (Facebook) + `browser.search`/`browser.open`
  on the page and its posts. These return post summaries/captions, not raw
  image files or image URLs.
- Image download/sampling attempt: `image-search` for
  "حلواني الملكة الفيوم almalekagroup" and "elmaleka sweets Fayoum logo pink"
  returned **other entities** (حلويات الملكة فرع الخمس/الزنتان — Libya;
  المالكي/El Malky dairy; شهد الملكة; الملكة للمجمدات; حلواني المملكة).
  All rejected as contamination; none was downloaded or sampled.
- Therefore: **no dominant-color pixel analysis was possible in this run.**
  Any hex below is a translation of described colors ("soft pink background",
  "pink gift box", "maroon box") into a usable starting palette, with low
  confidence, to be replaced by sampling the owner's logo/packaging files or
  a live-browser screenshot of the page before locking design tokens.

## 1. Identity facts (evidence-backed)

- Page display name: **الملكة للحلويات الشرقية والغربية**, handle
  `@almalekagroup`, professional account, **13,753 followers** at check.
  Evidence: https://facebook.com/almalekagroup
- Also self-described in captions as **سلسلة الملكة للحلويات والمخبوزات**
  ("chain of Al-Maleka sweets and bakeries"), hiring for "factory and
  branches". Evidence: https://www.facebook.com/reel/1036486682271735/
- Positioning line in logo lockup (as read from artwork): `elmaleka` +
  "for Eastern and Western sweets — the queen of original taste".
  Evidence: https://www.facebook.com/almalekagroup/posts/pfbid02jhspsHMYTtsksnmnpuWrwSDJbKi7ABgERc51MDBuJoFNbRjrCBsZ3zNPwSQsEHDal
- Tagline seen in artwork: **الملكة أصل الحلو** ("Al-Maleka, the origin of
  sweets"), with campaign line حلويات الملكه هتحلي اللمة.
  Evidence: https://www.facebook.com/almalekagroup/posts/pfbid02PEsyZV1qHiMcyYng1s2a2VQ3EzvVdg3T499eDNf8kriq1ujRcj7qS2R8fqXTAjmGl

## 2. Colors

### 2.1 What is actually evidenced (color words in post artwork summaries)

| Color role | Evidence wording | Posts |
|---|---|---|
| Soft/pale pink background | "soft pink background", "pink cloth… soft pink background with faint palm leaf shadows", "soft pink drapery" | tray post 2026-11-22; job post 2025-09-26; Mawlid box 2026-08-18 |
| Pink packaging | "open pink gift box" of Eastern sweets | 2026-04-23 |
| Pink graphic framing | "framed with pink graphic overlays"; "large pink billboard" (CGI reel) | 2025-05-03; 2026-11-28 |
| Deep maroon/burgundy block | "a maroon box lists vacancies" on the pink job artwork | 2025-09-26 |
| White display type on pink | "Large white Arabic text at the top: طبق يحلي أي مناسبة" | 2026-11-22 |
| Black premium gift box | "open black two-tiered box… luxury gift box" on soft pink | 2026-08-18 |
| Gold serving accents (food styling, not proven brand color) | "gold tray", "gold platter" | 2026-05-21; 2026-11-28 |

Evidence URLs:
- https://www.facebook.com/almalekagroup/posts/pfbid02jhspsHMYTtsksnmnpuWrwSDJbKi7ABgERc51MDBuJoFNbRjrCBsZ3zNPwSQsEHDal (pink gift box, logo top-left)
- https://www.facebook.com/almalekagroup/posts/pfbid02QYTLCzi3HHa2zrmqFVew7QAV2dqSe6PK8VLkZT6Y8CdHT8rKxM8We5adDetAnHtPl (soft pink bg, white headline)
- https://www.facebook.com/almalekagroup/posts/pfbid0ETXPdTq8ocxKDnM7nXzwp28zJ3mvSGfbCJdEFBoHU6RejeRa2QEwczUe6pVLcdWSl (soft pink bg, maroon box)
- https://www.facebook.com/almalekagroup/posts/pfbid024JE1gB6tD9vbcz2cZVhWRpyyXmAS6suhozs1HTgkeDJXDmWmFwCZG6kw2LCZB1Zal (black box on soft pink)
- https://www.facebook.com/almalekagroup/posts/pfbid0424dvdwW5pASsFQRzEBw7DeFbnGbujArXR3QyZX3txqHEadb43EaeQLpuh6uNBpEl (pink graphic overlays)
- https://www.facebook.com/almalekagroup/posts/pfbid02JCXJvUJxN6RPp8QPgdXTNobj9hE3MU7hKrDShWmyQXw3sypuKccuKStESNcxbcFCl (pink background, basbousa tray)

Conclusion (high confidence as a *family*, not as hex): the brand's public
artwork system is **pink-led** — pale pink fields, saturated pink packaging/
framing, white display type, with a deep maroon/burgundy as the dark
counterweight and black reserved for premium gift boxes. This corroborates
rejecting an invented generic red: the evidenced dark is maroon/burgundy on
pink, not bright red.

### 2.2 Proposed starting palette (design translation — NOT sampled)

Confidence is low for every exact hex; medium that each sits in the right
family. Replace by sampling owner assets before final tokens.

| Token | Proposed hex | Family confidence | Hex confidence | Basis |
|---|---|---|---|---|
| `brand-pink-soft` (field/bg) | `#F9E2EC` (range `#F6D7E4`–`#FBEAF1`) | High | Low | repeated "soft pink background" |
| `brand-pink` (packaging/primary) | `#E7548C` (range `#DE4E84`–`#EE6FA0`) | Medium-high | Low | "pink gift box", pink overlays/billboard |
| `brand-maroon` (dark counterweight/text) | `#7C1D3F` (range `#6E1836`–`#8E244D`) | Medium | Low | "maroon box" on pink artwork |
| `brand-white` | `#FFFFFF` | High | High | white headline type, white boxes/cups |
| `brand-black-premium` | `#1B1417` | Medium | Low | black two-tier gift box |
| `accent-gold` (styling only, use sparingly) | `#C9A24B` | Low as brand color | Low | gold trays/platters in food styling |

Not evidenced, do not claim: logo's own colors (never described in text),
any green/blue brand color (pistachio green appears only as food), gradients,
or a formal brand guideline.

## 3. Logo

- Latin wordmark **`elmaleka`** (lowercase as read), placed **top-left** of
  artwork as a consistent lockup, with a smaller descriptor line under it
  ("for Eastern and Western sweets — the queen of original taste").
  Evidence: 2026-04-23 post (URL above); also "brand logo appears in the
  upper left corner" 2026-11-22; "logo in the top-left corner" 2026-08-18.
- One artwork describes the mark as "logo with a **cupcake design**"
  (2025-04-23 basbousa/new-branch post, URL above).
- In-shop: a **large circular wall logo** with a stylized dessert graphic
  behind the café seating (2026-09-09):
  https://www.facebook.com/almalekagroup/posts/pfbid02NDFTgMegifBDywSpQhyQqubXmF7iGbNegvfsHp8Ny1xoqhvGTGSBdcDiV3fwxjBCl
- Branded chocolate disc on desserts (2026-05-21 carousel):
  https://www.facebook.com/almalekagroup/posts/pfbid0gsdcgz65PBNetPv4YGoZ9Q5tBYDncPahTXcdrMxKMB2Li2ibhmqvvsMNJ4ndwNFEl
- Legibility warning: automated reads repeatedly misread the stylized
  wordmark as "Emaika / Eemaika / Elmaika / سرمايكا / إيمايكا". That is an OCR
  artifact, but it signals a highly stylized script wordmark that machines
  (and possibly first-time customers) struggle to parse. Do not redraw it
  from these reads; obtain the vector/original from the owner.
- Unknown: crown/queen iconography in the actual logo (not described for
  *this* brand — crown logos found in image search belong to other
  "الملكة" shops and were rejected), logo colors, clear-space, Arabic
  wordmark form.

## 4. Typography (artwork, not font identification)

- Large, bold Arabic display headlines as the hero of each artwork
  (e.g. طبق يحلي أي مناسبة; الحلويات الشرقي لازم من الملكة; مطلوب للتوظيف;
  الشرقي على اصوله; دلّع اللي بتحبه ببوكس حلو), white on pink in at least
  the 2026-11-22 artwork. Evidence URLs in §2/§6.
- Consistent footer strip on artwork: logo + three phone numbers + branch
  addresses (2026-05-21, 2026-11-22, 2025-05-03 posts).
- Font family name: **unknown** — no source names it; do not guess. For the
  system UI this argues for a bold, friendly Arabic display weight for
  headings paired with a clean Arabic text face, matched visually once
  owner artwork files are in hand.

## 5. Imagery style

- Hero product photography: open gift boxes / round aluminium trays of
  Eastern sweets shot close and abundant (baklava, basbousa, kunafa,
  nut-topped pieces), pink cloth/backdrop, pistachio bowl prop, palm-leaf
  shadows. (2026-04-23; 2026-11-22)
- Hand-presented desserts: gloved hand holding clay-pot/cup desserts
  against a blurred refrigerated display case — "presenter" format repeated
  across carousel slides. (2026-05-21)
- People-forward reels: young presenter in-shop holding cakes/trays/gift
  baskets, large white mascot figure, chef statue; bright modern shop,
  black ceiling + LED lighting in one tour. (2026-12-09 reel
  https://www.facebook.com/reel/1463020532682796/ ; 2026-10-31 tour
  https://www.facebook.com/reel/1671811237633156/ ; hiring reel
  https://www.facebook.com/reel/1036486682271735/)
- Seasonal CGI: pink billboard tearing open to reveal a chocolate cake on a
  gold platter — "كل مناسبة وليها حلاوة. والملكة دايمًا معاها" (2026-11-28,
  https://www.facebook.com/reel/1140729084997152/).
- Café/lifestyle: two men with coffee + plated desserts at a marble table,
  circular wall logo behind, headline حلويات بطعم زمان. (2026-09-09, URL §3)

## 6. Tone of voice (captions, verbatim where quoted)

Egyptian dialect, playful, occasion/gifting-led, confident-superlative,
short hook + phones/branches. Examples:

- «متسحلش دماغك وخد علبة حلويات شرقي من الملكة» (2026-04-23)
- «طبق من الملكة يحلي اي مناسبة» (2026-11-22)
- «اختار ال بتحبه من الملكة وخليك متأكد انك دايماً هتلاقيه» (2026-05-21)
- «الناس بتعمل حلويات وإحنا بنخترعها» (2025-05-03) — innovation claim;
  naming contest for a chocolate-kunafa-pistachio layered cake.
- «لأن الشرقي له هيبة وإحنا بنقدمه على أصوله» / artwork «الشرقي على اصوله»
  (2026-07-04, https://www.facebook.com/almalekagroup/posts/pfbid036uooYFmuMc6gexz2suC6oWoMfh3tny8wa9CYPdxXmr61DBEfdkLiJy7KdUxLS9TZl)
- «بوكسات حلاوة المولد في الملكة مختلفة» (2026-08-18)
- «حلويات الملكة مختلفة عن أي مكان تاني» (2026-09-23,
  https://www.facebook.com/reel/1064365066490948/)
- «ليه ممكن تسيب كل مكان وتيجي أبشواي؟» (2026-10-31) — destination framing
  for Abshaway.
- «اوعااا تكون مش واخد بالك ان افتتاح فرع الملكه الجديد باقي عليه اقل من ٨ ايام»
  (2025-04-23) — elongated dialect spelling for emphasis.
- Hiring: «لو عندك شغف بالمطبخ وعينك ميزان ومزاجك حلو زي اللي بنقدمه كلمنا فورًا»
  (2025-09-26).

## 7. Products (evidenced lines)

- Eastern sweets: baklava, basbousa, kunafa, syrup pastries, assorted
  trays/boxes, clay-pot desserts (caramelized custard w/ hazelnut, layered
  cups), chocolate-kunafa-pistachio layered cake. (posts above)
- Western: cakes/tort (incl. heart-shaped, half-and-half, 3D cakes per
  hiring), gateau slices, French pastry, chocolate mousse cake.
  (2026-12-09; 2026-09-23; hiring posts)
- Mawlid season: nut/sesame halawa bars, almond/pistachio clusters,
  wooden lattice + marble-pattern two-tier gift boxes, Mawlid bride dolls.
  (2025-08-28, https://www.facebook.com/almalekagroup/posts/pfbid02TZxDkwsVvtfccKei4H3Zd1NspgVMZ2XKQAH46mmcq8u5nL6XQmPrMdXq5U5BBorxl ; 2026-08-18)
- Chocolate/gifting: Bonboniere wrapped-chocolate boxes, chocolate-coated
  stuffed dates (dark/white), gift baskets. (2026-09-23; 2026-12-09)
- Café/drinks + party supplies: coffee/barista role, cold drinks, party
  decorations/gifts, in-shop seating. (hiring reel; 2026-10-31 tour;
  2026-09-09)
- Staffing evidence of production structure: Western cake chef, Western
  pastry chef + assistant, French pastry chef, dairy/milk-dessert chef,
  Eastern chef, sponge chef, Eastern sales, barista, 3D cake chef, gateau
  chef, equipment assistants; "factory and branches", housing offered.
  (2025-09-26; 2026-06-20)

## 8. Branches / contact (as printed on artwork)

- Three Fayoum locations repeatedly printed; named in one post's places as:
  **Al-Jarhi Ceramics branch, Al-Matafi Square branch, Sheikh Abd El-Alim
  Mosque branch** (2025-05-03 post). Earlier artwork (2025-01-02) lists two
  pins: Ibshaway near Midan Al-Matafi and near Sheikh Abd El-Alim Mosque —
  consistent with growth to three by 2025-04/05 (new-branch countdown
  2025-04-23).
- Third-party directory corroboration (lower trust): "ابشواي ميدان المطافى،
  بمحلات الملعب، بجوار مسجد الشيخ عبد العليم" + phone ending 4492 —
  https://2allk-fen.com/%d9%85%d8%ad%d9%84%d8%a7%d8%aa-%d8%a7%d9%84%d8%ad%d9%84%d9%88%d9%8a%d8%a7%d8%aa-%d8%a7%d9%84%d8%b4%d8%b1%d9%82%d9%8a%d8%a9-%d9%81%d9%8a-%d8%a7%d9%84%d9%81%d9%8a%d9%88%d9%85/
  (note: it may conflate two branch landmarks into one address; the page's
  own artwork treating them as separate branches wins).
- Phones printed on artwork: **01005394492, 01024742726, 01010771729**
  (2026-05-21); hiring phone 0100 232 4246 (2025-09-26) and 01010771729
  (2026-06-20). WhatsApp number also printed (digits not extracted).
- Delivery mentioned in 2026-12-09 reel summary; terms unknown.

## 9. Rejected contamination (do not use)

Other "الملكة/المالكي" entities surfaced and excluded: El Maleka pasta
(ElMalekaEgypt), حلويات الملكة Libya (Al-Khums/Az-Zintan, crown+Q gold
logo), شهد الملكة, المالكي dairy (pink/blue swoosh), الملكة للمجمدات,
حلواني المملكة, Alexandria/Minya El-Qamh/Boulaq/Damietta "حلواني الملكة"
place listings, Behance "منيو حلواني الملكة" (unverified attribution).
None of their colors/logos/branches are evidence for almalekagroup.

## 10. Design implications for the الملكة system (inference, labelled)

1. Brand-led UI should be pink-family: soft pink fields, saturated pink
   primary, maroon for dark text/headers, white surfaces — pending sampled
   hexes from owner assets. Avoid generic bright red.
2. Bold Arabic display headlines + short Masri hooks mirror their artwork;
   keep system microcopy in that register where customer-facing.
3. Occasion/gifting is the commercial core (Mawlid boxes, birthdays,
   gatherings, "طبق يحلي أي مناسبة") — gift-box/bonboniere and seasonal
   lines deserve first-class product structure, not a generic sweets list.
4. Three branches + factory + café/barista + party supplies = multi-branch
   with production, exactly the architecture already assumed; branch names
   above are the seed data (verify exact Arabic branch names with owner).
5. Next verification step (needs live browser or owner files): screenshot
   page profile/cover + 3–5 artwork posts, sample dominant colors, confirm
   logo form/colors and branch Arabic names/addresses, then replace §2.2
   hexes with sampled values.
