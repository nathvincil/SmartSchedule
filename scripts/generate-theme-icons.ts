import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { ACCENT_META, ALL_ACCENTS, type Accent } from "../src/lib/themeCatalog";

const root = path.resolve(import.meta.dirname, "..");
const sourcePath = path.join(root, "branding/icon-source.png");
const iosAssets = path.join(root, "ios/App/App/Assets.xcassets");
const androidRes = path.join(root, "android/app/src/main/res");
const androidManifest = path.join(root, "android/app/src/main/AndroidManifest.xml");
const webThemeIcons = path.join(root, "public/theme-icons");
const aliasStart = "        <!-- FASTI_THEME_ICON_ALIASES_START -->";
const aliasEnd = "        <!-- FASTI_THEME_ICON_ALIASES_END -->";

const androidSizes = {
  mdpi: 48,
  hdpi: 72,
  xhdpi: 96,
  xxhdpi: 144,
  xxxhdpi: 192,
} as const;

function androidResource(theme: Accent): string {
  return `fasti_theme_${theme.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;
}

function launcherAlias(theme: Accent): string {
  return theme === "default" ? "DefaultLauncherAlias" : `Theme_${theme}`;
}

function iconSvg(theme: Accent, size: number): Buffer {
  const [primary, secondary] = ACCENT_META[theme].colors;
  return Buffer.from(`
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${primary}" />
          <stop offset="1" stop-color="${secondary}" />
        </linearGradient>
        <radialGradient id="light" cx="20%" cy="8%" r="92%">
          <stop offset="0" stop-color="#fff" stop-opacity=".22" />
          <stop offset=".52" stop-color="#fff" stop-opacity="0" />
          <stop offset="1" stop-color="#080811" stop-opacity=".14" />
        </radialGradient>
      </defs>
      <rect width="${size}" height="${size}" fill="url(#tile)" />
      <rect width="${size}" height="${size}" fill="url(#light)" />
    </svg>
  `);
}

async function canonicalMark(size: number): Promise<Buffer> {
  const { data, info } = await sharp(sourcePath)
    .resize(size, size, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = Buffer.from(data);
  const threshold = 130;
  const full = 236;
  for (let index = 0; index < pixels.length; index += info.channels) {
    const lightestDarkChannel = Math.min(pixels[index], pixels[index + 1], pixels[index + 2]);
    const extractedAlpha = Math.max(0, Math.min(255, Math.round(((lightestDarkChannel - threshold) / (full - threshold)) * 255)));
    pixels[index + 3] = Math.round((extractedAlpha * pixels[index + 3]) / 255);
  }
  return sharp(pixels, { raw: info }).png().toBuffer();
}

function holidayDecorationSvg(theme: Accent, size: number): Buffer | null {
  const svg = (body: string) => Buffer.from(`<svg width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">${body}</svg>`);
  switch (theme) {
    case "halloween":
      return svg(`
        <g transform="translate(7 3) rotate(-9 26 18)" stroke="#171020" stroke-linejoin="round">
          <path d="M10 28h43L38 19 32 3 20 20z" fill="#231334" stroke-width="2.4"/>
          <path d="M9 28c11-4 34-4 46 1-5 7-38 7-46-1z" fill="#4c1d72" stroke-width="2.2"/>
          <path d="M19 21h23l-2 6H17z" fill="#f59e0b" stroke-width="1.5"/>
        </g>
        <g transform="translate(67 68)" stroke="#3b1607" stroke-linejoin="round">
          <path d="M14 0c-1 4 0 7 3 9" fill="none" stroke="#3f6212" stroke-width="3.3" stroke-linecap="round"/>
          <path d="M14 5C4 4 0 12 1 20c1 9 7 13 15 12 10 1 15-5 15-14 0-8-6-14-17-13z" fill="#ff8a12" stroke-width="2"/>
          <path d="M8 14l4 3H5zm15 0l-4 3h7zM9 23c5 4 10 4 15 0-3 8-12 8-15 0z" fill="#24110d" stroke="none"/>
        </g>
      `);
    case "christmas":
      return svg(`<g transform="translate(7 1) rotate(-10 28 24)"><path d="M8 31C19 11 34 4 48 6c-8 6-11 15-12 25z" fill="#dc2626" stroke="#7f1d1d" stroke-width="2"/><path d="M7 30c12-3 23-2 33 2l-2 8c-10-4-21-5-33-1z" fill="#fff"/><circle cx="49" cy="7" r="7" fill="#fff"/></g><g fill="#fff" opacity=".85"><circle cx="15" cy="65" r="2"/><circle cx="84" cy="44" r="2.4"/><circle cx="75" cy="85" r="1.8"/></g>`);
    case "valentines":
      return svg(`<g fill="#fff" opacity=".9"><path d="M75 72c-10-9-17-15-17-24 0-11 14-15 20-5 7-10 21-6 21 5 0 9-8 16-24 24z"/><path d="M15 27C8 21 4 17 4 11 4 3 14 1 18 8c4-7 14-5 14 3 0 6-5 11-17 16z" opacity=".72"/></g>`);
    case "lunarNewYear":
      return svg(`<g transform="translate(70 4)"><path d="M0 8h25" stroke="#7f1d1d" stroke-width="3"/><rect x="4" y="8" width="18" height="25" rx="6" fill="#dc2626" stroke="#fef08a" stroke-width="2"/><path d="M13 33v10m-5-2 5 5 5-5" stroke="#fef08a" stroke-width="2" fill="none"/><path d="M5 19h16" stroke="#fef08a" stroke-width="1.5"/></g>`);
    case "newYearsEve":
      return svg(`<g fill="none" stroke="#fff" stroke-linecap="round"><path d="M78 11v18M69 20h18M72 14l12 12m0-12L72 26" stroke-width="2"/><path d="M14 72v14M7 79h14M10 75l8 8m0-8-8 8" stroke-width="1.6"/></g>`);
    case "stPatricks":
      return svg(`<g transform="translate(72 71) rotate(-15 12 12)" fill="#dcfce7" stroke="#166534" stroke-width="1.5"><circle cx="8" cy="8" r="7"/><circle cx="18" cy="8" r="7"/><circle cx="8" cy="18" r="7"/><circle cx="18" cy="18" r="7"/><path d="M13 14c5 9 7 14 8 19" fill="none" stroke-width="3"/></g>`);
    case "easterBloom":
      return svg(`<g transform="translate(70 65)"><ellipse cx="9" cy="0" rx="6" ry="15" fill="#fff" transform="rotate(-12 9 0)"/><ellipse cx="22" cy="1" rx="6" ry="15" fill="#fff" transform="rotate(12 22 1)"/><circle cx="16" cy="18" r="14" fill="#fff"/><circle cx="11" cy="16" r="2" fill="#4c1d95"/><circle cx="21" cy="16" r="2" fill="#4c1d95"/></g>`);
    case "diwali":
      return svg(`<g transform="translate(67 70)"><path d="M1 17c9 8 23 8 32 0-2 13-29 13-32 0z" fill="#fef08a" stroke="#7c2d12" stroke-width="2"/><path d="M17 16c-8-8-1-16 1-20 7 9 6 15-1 20z" fill="#fff7a8" stroke="#f97316" stroke-width="2"/></g>`);
    case "thanksgiving":
      return svg(`<g transform="translate(72 72) rotate(-22 10 10)"><path d="M3 25C0 11 8 1 25 2c-1 15-9 23-22 23z" fill="#fef3c7" stroke="#78350f" stroke-width="2"/><path d="M4 23 22 5M10 17l-1-8m7 2 7 1" stroke="#92400e" stroke-width="1.5"/></g>`);
    default:
      return null;
  }
}

async function renderIcon(theme: Accent, size: number): Promise<Buffer> {
  const decoration = holidayDecorationSvg(theme, size);
  const layers: sharp.OverlayOptions[] = [{ input: await canonicalMark(size) }];
  if (decoration) layers.push({ input: decoration });
  return sharp(iconSvg(theme, size))
    .composite(layers)
    .png()
    .toBuffer();
}

async function writeIosIcon(theme: Accent): Promise<void> {
  if (theme === "default") return;
  const directory = path.join(iosAssets, `FastiThemeIcon_${theme}.appiconset`);
  await fs.mkdir(directory, { recursive: true });
  const icon = await sharp(await renderIcon(theme, 1024))
    .removeAlpha()
    .png({ palette: true, colors: 256, quality: 96, dither: 0.7, effort: 10 })
    .toBuffer();
  await fs.writeFile(path.join(directory, "FastiThemeIcon-1024.png"), icon);
  await fs.writeFile(path.join(directory, "Contents.json"), `${JSON.stringify({
    images: [{ filename: "FastiThemeIcon-1024.png", idiom: "universal", platform: "ios", size: "1024x1024" }],
    info: { author: "xcode", version: 1 },
  }, null, 2)}\n`);
}

async function writeAndroidIcon(theme: Accent): Promise<void> {
  if (theme === "default") return;
  const resource = androidResource(theme);
  await Promise.all(Object.entries(androidSizes).map(async ([density, size]) => {
    const directory = path.join(androidRes, `mipmap-${density}`);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, `${resource}.png`), await renderIcon(theme, size));
  }));
}

async function writeWebIcon(theme: Accent): Promise<void> {
  if (theme === "default") return;
  await fs.mkdir(webThemeIcons, { recursive: true });
  await fs.writeFile(path.join(webThemeIcons, `FastiThemeIcon_${theme}.png`), await renderIcon(theme, 512));
}

function manifestAlias(theme: Accent): string {
  const isDefault = theme === "default";
  const icon = isDefault ? "@mipmap/ic_launcher" : `@mipmap/${androidResource(theme)}`;
  return `        <activity-alias
            android:name=".launcher.${launcherAlias(theme)}"
            android:enabled="${isDefault ? "true" : "false"}"
            android:exported="true"
            android:icon="${icon}"
            android:roundIcon="${icon}"
            android:label="@string/app_name"
            android:targetActivity=".MainActivity">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity-alias>`;
}

async function updateAndroidManifest(): Promise<void> {
  const manifest = await fs.readFile(androidManifest, "utf8");
  if (!manifest.includes(aliasStart) || !manifest.includes(aliasEnd)) {
    throw new Error("Android theme icon alias markers are missing");
  }
  const aliases = ALL_ACCENTS.map(manifestAlias).join("\n\n");
  const before = manifest.slice(0, manifest.indexOf(aliasStart));
  const after = manifest.slice(manifest.indexOf(aliasEnd) + aliasEnd.length);
  await fs.writeFile(androidManifest, `${before}${aliasStart}\n${aliases}\n${aliasEnd}${after}`);
}

await Promise.all(ALL_ACCENTS.map(async (theme) => {
  await Promise.all([writeIosIcon(theme), writeAndroidIcon(theme), writeWebIcon(theme)]);
}));
await updateAndroidManifest();
console.log(`Generated ${ALL_ACCENTS.length - 1} integrated native and web theme icons from branding/icon-source.png.`);
