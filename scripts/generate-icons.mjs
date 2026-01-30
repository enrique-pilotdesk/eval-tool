/**
 * Generate app icons from SVG
 *
 * Usage: node scripts/generate-icons.mjs
 *
 * Requires: npm install sharp png-to-ico --save-dev
 */

import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

async function generateIcons() {
  // Dynamic import to avoid errors if not installed
  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    console.error('Please install sharp: npm install sharp --save-dev');
    process.exit(1);
  }

  const svgPath = join(rootDir, 'assets', 'logo.svg');
  const svgBuffer = readFileSync(svgPath);

  // Ensure build directory exists
  const buildDir = join(rootDir, 'assets', 'icons');
  mkdirSync(buildDir, { recursive: true });

  // Generate PNGs at various sizes
  const sizes = [16, 32, 64, 128, 256, 512, 1024];

  for (const size of sizes) {
    await sharp(svgBuffer)
      .resize(size, size)
      .png()
      .toFile(join(buildDir, `icon-${size}.png`));
    console.log(`Generated icon-${size}.png`);
  }

  // Copy 512 as the main icon for Linux
  await sharp(svgBuffer)
    .resize(512, 512)
    .png()
    .toFile(join(buildDir, 'icon.png'));
  console.log('Generated icon.png (512x512)');

  // For macOS, electron-forge can use PNG and convert to icns
  // For Windows .ico, we need multiple sizes bundled
  try {
    const pngToIco = (await import('png-to-ico')).default;
    const pngBuffers = await Promise.all(
      [16, 32, 48, 64, 128, 256].map(size =>
        sharp(svgBuffer).resize(size, size).png().toBuffer()
      )
    );
    const icoBuffer = await pngToIco(pngBuffers);
    writeFileSync(join(buildDir, 'icon.ico'), icoBuffer);
    console.log('Generated icon.ico');
  } catch {
    console.warn('png-to-ico not installed, skipping .ico generation');
    console.warn('Install with: npm install png-to-ico --save-dev');
  }

  console.log('\nDone! Icons generated in assets/icons/');
  console.log('\nFor macOS .icns, use iconutil or an online converter with icon-1024.png');
}

generateIcons().catch(console.error);
