/**
 * The app's icons, rendered from icons/icon.svg by Chromium (Playwright) and written as PNG.
 *
 *   node qa/build-icons.mjs     # rewrites icons/*.png; commit them with the SVG
 *
 * What each one is for (W3C Web Application Manifest; Apple, "Configuring Web Applications"):
 *   icon-192.png, icon-512.png   purpose "any": the drawing on a rounded square, corners transparent
 *   icon-maskable-512.png        purpose "maskable": full square, the drawing inside the centred circle of
 *                                radius 40 % that every mask keeps (tests/node/web-manifest.test.mjs checks it)
 *   apple-touch-icon.png         180 x 180, full square and opaque: iOS rounds it itself and fills any
 *                                transparency with black, so it is written as RGB with no alpha at all
 *
 * The pixels come back from a canvas (getImageData) and are encoded here, so the colour type is ours to
 * choose rather than whatever a screenshot writes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import zlib from "node:zlib";
import { chromium } from "playwright";

const ROOT = new URL("../", import.meta.url);
const svg = readFileSync(new URL("icons/icon.svg", ROOT), "utf8");

/** The source with its square ground made rounded (radius as a share of the side) and its drawing scaled about the centre. */
function variant({ round = 0, scale = 1 }) {
  let out = svg;
  if (round) out = out.replace('<rect id="ground" width="512" height="512"', `<rect id="ground" width="512" height="512" rx="${512 * round}"`);
  // The drawing keeps its own transform (its centring) inside the scale
  if (scale !== 1) out = out.replace('<g id="art"', `<g transform="translate(256 256) scale(${scale}) translate(-256 -256)"><g id="art"`).replace("</g>\n</svg>", "</g></g>\n</svg>");
  return out;
}

const ICONS = [
  { file: "icons/icon-192.png", size: 192, svg: variant({ round: 0.22 }), alpha: true },
  { file: "icons/icon-512.png", size: 512, svg: variant({ round: 0.22 }), alpha: true },
  { file: "icons/icon-maskable-512.png", size: 512, svg: variant({ scale: 0.8 }), alpha: false },
  { file: "icons/apple-touch-icon.png", size: 180, svg: variant({ scale: 0.92 }), alpha: false }
];

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** An 8-bit PNG, RGBA (colour type 6) or RGB (2), every row with filter 0. */
export function encodePng(width, height, rgba, alpha) {
  const channels = alpha ? 4 : 3;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < channels; k++) raw[y * (stride + 1) + 1 + x * channels + k] = rgba[(y * width + x) * 4 + k];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

async function render(page, icon) {
  return page.evaluate(
    async ({ source, size }) => {
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, size, size);
      return Array.from(ctx.getImageData(0, 0, size, size).data);
    },
    { source: icon.svg, size: icon.size }
  );
}

async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><title>icons</title>");
    for (const icon of ICONS) {
      const rgba = Buffer.from(await render(page, icon));
      if (!icon.alpha && rgba.some((v, i) => i % 4 === 3 && v !== 255)) throw new Error(`${icon.file}: the full-square variant has transparent pixels`);
      writeFileSync(new URL(icon.file, ROOT), encodePng(icon.size, icon.size, rgba, icon.alpha));
      console.log(`wrote ${icon.file} (${icon.size} px, ${icon.alpha ? "RGBA" : "RGB"})`);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) await main();
