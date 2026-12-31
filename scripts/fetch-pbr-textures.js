// Downloads CC0 Public Domain 1K PBR textures (Diffuse, Normal GL, Roughness) from Poly Haven
// and compresses them via ImageMagick into lightweight WebP maps under public/assets/pbr/.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT_BASE = path.join(ROOT, 'public', 'assets', 'pbr');
const TMP_DIR = path.join(ROOT, '_scratch', 'pbr-tmp');

const PACKS = [
    { out: 'mahogany', polyHavenId: 'dark_wood' },
    { out: 'ebony', polyHavenId: 'flamed_black_veneer' },
    { out: 'teak', polyHavenId: 'cherry_veneer' },
    { out: 'coral', polyHavenId: 'coral_fort_wall_01' },
    { out: 'walnut', polyHavenId: 'black_walnut_veneer_01' },
    { out: 'obsidian', polyHavenId: 'dark_rock' },
    { out: 'marble', polyHavenId: 'marble_01' },
];

const FORCE_REFETCH = process.argv.includes('--force');

async function downloadFile(url, dest) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
}

function compressToWebp(src, dest, size, quality) {
    execFileSync('magick', [
        src,
        '-resize', `${size}x${size}>`,
        '-strip',
        '-quality', String(quality),
        dest,
    ], { stdio: 'pipe' });
}

async function main() {
    fs.mkdirSync(OUT_BASE, { recursive: true });
    fs.mkdirSync(TMP_DIR, { recursive: true });

    let totalBytes = 0;

    for (const pack of PACKS) {
        const metaRes = await fetch(`https://api.polyhaven.com/files/${pack.polyHavenId}`);
        if (!metaRes.ok) throw new Error(`Failed metadata for ${pack.polyHavenId}`);
        const meta = await metaRes.json();

        const destDir = path.join(OUT_BASE, pack.out);
        fs.mkdirSync(destDir, { recursive: true });

        const maps = [
            { key: 'albedo', url: meta.Diffuse?.['1k']?.jpg?.url || meta.Diffuse?.['1k']?.png?.url, size: 1024, q: 80 },
            { key: 'normal', url: meta.nor_gl?.['1k']?.jpg?.url || meta.nor_gl?.['1k']?.png?.url, size: 512, q: 82 },
            { key: 'roughness', url: meta.Rough?.['1k']?.jpg?.url || meta.Rough?.['1k']?.png?.url, size: 512, q: 78 },
        ];

        for (const m of maps) {
            if (!m.url) {
                console.warn(`Missing ${m.key} map for ${pack.polyHavenId}`);
                continue;
            }
            const outPath = path.join(destDir, `${m.key}.webp`);
            if (!FORCE_REFETCH && fs.existsSync(outPath)) {
                const bytes = fs.statSync(outPath).size;
                totalBytes += bytes;
                console.log(`  [${pack.out}] ${m.key}.webp -> ${(bytes / 1024).toFixed(1)} KB (cached)`);
                continue;
            }
            const ext = path.extname(new URL(m.url).pathname) || '.jpg';
            const tmpPath = path.join(TMP_DIR, `${pack.out}_${m.key}${ext}`);
            await downloadFile(m.url, tmpPath);
            compressToWebp(tmpPath, outPath, m.size, m.q);
            const bytes = fs.statSync(outPath).size;
            totalBytes += bytes;
            console.log(`  [${pack.out}] ${m.key}.webp -> ${(bytes / 1024).toFixed(1)} KB`);
        }
    }

    fs.rmSync(TMP_DIR, { recursive: true, force: true });
    console.log(`Done! Total compressed CC0 PBR pack size: ${(totalBytes / 1024).toFixed(1)} KB.`);
}

main().catch((err) => {
    console.error('PBR fetch failed:', err);
    process.exit(1);
});
