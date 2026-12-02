# Scan jig: bill of materials

Prices are in USD and were checked on **2026-12-01**. They don't include shipping or tax, and they change, so look
again before ordering.

"Checked" says how each price was confirmed:
- **page**: I opened the product page and read the price there.
- **search**: the shop's page blocked automated visits (a bot check), so the price comes from search results for
  that page.

## Needed

| # | Item | Qty to buy | Used | Price | Checked | Link |
|---|---|---|---|---|---|---|
| 1 | **Matte black PLA**, 1.75 mm, 1 kg: Polymaker Panchroma Matte PLA (formerly PolyTerra), Charcoal Black | 1 spool | about 400 g (all the non-white parts) | $18.99 | page | [shop.polymaker.com](https://shop.polymaker.com/products/matte-pla) |
| 2 | **White PLA**, 1.75 mm, 1 kg: Elegoo PLA, White | 1 spool | about 50 g (diffusers, light boxes) | $13.99 | page (price is "from"; White is listed) | [us.elegoo.com](https://us.elegoo.com/products/pla-filament-1-75mm-colored-1kg) |
| 3 | **LED strip**: SuperLightingLED 90CRI DC5V USB 320 chips/m FCOB strip. Choose 8 mm, **Natural White (4000K)**, **USB connector**, **1 m**, **IP20** | 1 | two 75 mm pieces | $5.98 ($3.98 + $2.00 for the USB plug) | page | [superlightingled.com](https://www.superlightingled.com/90cri-dc5v-usb-320-chipsm-high-density-flexible-fcob-led-light-strip-p-3969.html) |
| 4 | **Strip-to-wire connectors**, 8 mm 2-pin, solderless, screw terminals (no leads included): HitLights CON-8S-TB-SW-12PK | 1 pack of 12 | 2 | $7.99 | page | [hitlights.com](https://hitlights.com/products/2pin-8mm-connector-12pk) |
| 4a | **Hook-up wire**, 20 AWG stranded, 2-conductor red/black: Armacost Lighting 570202 flat ribbon, 24 ft (HitLights recommends 18–20 AWG stranded for these terminals) | 1 roll | about 40 cm | $10.15 | search | [homedepot.com](https://homedepot.com/p/Armacost-Lighting-24-ft-8-m-20-AWAG-2C-Red-Black-Flat-Ribbon-Cable-570202/315030762) |
| 5 | **Rubber feet**: 3M Bumpon SJ5302, clear, 7.9 mm dome | 1 pack of 80 | 4 to 8 | $10.29 | search (page has a bot check) | [zoro.com](https://www.zoro.com/3m-bumper-self-adhesive-0085-in-h-sj5302/i/G0443161/) |
| 6 | **USB power**: any 5 V USB-A charger or power bank, 0.5 A or more | 1 | the strip draws about 0.25 A (0.15 m × 8 W/m = 1.2 W) | $0: use one you have | n/a | n/a |

**Amazon alternatives for the LED strip (item 3).** These ship faster and without overseas shipping. Their prices
are **not checked**: Amazon blocks automated visitors, and search results didn't show them. 5 V USB COB strips like
these usually sell for about $8–13 on Amazon, but look on the listing before you buy.
- [Gingsow USB 5V COB, 1 m, Natural White 4000K, dimmable](https://www.amazon.com/Gingsow-Dimmable-Flexible-Cuttable-Backlight/dp/B0CZHWHSNL):
  the listing says it has a built-in 10–100 % dimmer, so you can skip the $19.99 dimmer (item 7).
- [Clearhill 5V USB COB, 1 m, Natural White 4000K, 320 LEDs/m, 8 mm, IP20](https://www.amazon.com/Clearhill-Natural-Waterproof-Flexible-Decoration/dp/B0DZN3F43Q):
  8 mm wide, so it fits the item 4 connectors.
- [AINEEDY USB COB, 1 m, 4000K, 320 LEDs](https://www.amazon.com/AINEEDY-COB-LED-Lights-Backlight/dp/B0G8L9TCTF):
  its spec sheet also says "Cold White", so check the colour before you order.

Whichever you buy, check the strip's width (8 mm for the item 4 connectors; 10 mm needs 10 mm connectors) and that
it has cut marks about every 25 mm (see below).

**Total for the needed items: $67.39**, plus shipping. SuperLightingLED ships from overseas, with free shipping
only over $299, so its shipping can cost more than the strip.

## Optional

| # | Item | Why | Price | Checked | Link |
|---|---|---|---|---|---|
| 7 | **USB inline dimmer**, 5 V rotary, single colour | Turns the LEDs down if the card looks washed out | $19.99 | page | [neonific.com](https://neonific.com/products/usb-led-dimmer-5v-brightness-control-switch-for-led-strips) |
| 8 | **WAGO 221-413 lever nuts**, 3-wire, 10 pack (two needed: one for +, one for −) | Joins the two strip pigtails (+ to +, − to −) without soldering. Twisting and taping, or soldering with heat-shrink, also works | about $5–6 | search | [homedepot.com](https://www.homedepot.com/p/WAGO-221-413-996-010-3-Wire-Lever-Nut-10-Pack-60338741/318072979) |

**Total with the optional items: about $93**, plus shipping.

## Not needed

- **Diffuser material**: the diffusers are printed in white PLA (1.2 mm, 100 % infill). Tracing paper or a frosted
  sheet cut to 91 × 51 mm also fits the 1.6 mm grooves, if you'd rather.
- **Screws, magnets, heat-set inserts**: none. The parts are located by printed pins (Ø5), square tenons and
  halving joints, and gravity holds the phone and deck in place.
- **Other wire**: item 4a covers both connector leads and the join under the deck (about 40 cm in all).

## Check before you cut the LED strip

Each light box fits a strip up to **77 mm** long (81.6 mm inside). You need a cut mark (a pair of copper pads)
at about 75 mm.
- 320-chip/m 5 V COB strips usually have cut marks every 25 mm, so 75 mm is three segments.
- The SuperLightingLED page also says the current 5 V 8 mm strips "can be cut in 50cm increments". That probably
  means the lengths they sell, but check the pads on the strip when it arrives, or ask them first.
- If the marks really are 50 cm apart, buy any 5 V USB COB strip whose listing gives cut marks every 25 mm.

## Where the filament goes

Estimated from the model's volumes, with 3 walls and 15–20 % infill. Thin parts print almost solid.

| Part | Qty | Colour | Solid volume each |
|---|---|---|---|
| Base | 1 | matte black | 136 cm³ |
| Deck (phone cradle) | 1 | matte black | 115 cm³ |
| Chute | 1 | black (or any) | 28 cm³ |
| Stand wedge | 2 | black (or any) | 38 cm³ |
| Stand tie bar | 2 | black (or any) | 18 cm³ |
| Height spacers kit | 1 | black (or any) | 3 cm³ |
| Centring shims kit | 1 | black (or any) | 19 cm³ |
| Diffuser panel | 2 | white | 6 cm³ |
| Light box | 2 | white | 14 cm³ |

That's about 450 cm³ solid in all, which prints at about 330–400 g with infill: well inside one black spool. The
white parts use about 50 g.
