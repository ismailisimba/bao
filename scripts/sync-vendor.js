// Copies browser-ready vendored libraries from node_modules into public/vendor/
// so the web app, PWA, Docker image, and Capacitor Android bundle work 100% offline with zero external CDNs.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const VENDOR = path.join(ROOT, 'public', 'vendor');

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function copyFile(src, dest) {
    ensureDir(path.dirname(dest));
    fs.copyFileSync(src, dest);
}

function copyDir(srcDir, destDir) {
    ensureDir(destDir);
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);
        if (entry.isDirectory()) {
            copyDir(srcPath, destPath);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

function main() {
    fs.rmSync(VENDOR, { recursive: true, force: true });
    ensureDir(VENDOR);

    // 1. Three.js core + required addons + local Draco WASM decoder
    const threeRoot = path.join(ROOT, 'node_modules', 'three');
    copyFile(
        path.join(threeRoot, 'build', 'three.module.js'),
        path.join(VENDOR, 'three', 'three.module.js')
    );
    const threeCore = path.join(threeRoot, 'build', 'three.core.js');
    if (fs.existsSync(threeCore)) {
        copyFile(threeCore, path.join(VENDOR, 'three', 'three.core.js'));
    }

    const addons = [
        'controls/OrbitControls.js',
        'loaders/GLTFLoader.js',
        'loaders/DRACOLoader.js',
        'utils/BufferGeometryUtils.js',
    ];
    for (const rel of addons) {
        const src = path.join(threeRoot, 'examples', 'jsm', rel);
        if (fs.existsSync(src)) {
            const dest = path.join(VENDOR, 'three', 'addons', rel);
            ensureDir(path.dirname(dest));
            // Rewrite bare 'three' specifier so zero inline <script type="importmap"> is needed (strict CSP + older WebViews)
            const depth = rel.split('/').length;
            const relToThree = '../'.repeat(depth) + 'three.module.js';
            const content = fs.readFileSync(src, 'utf8')
                .replace(/from\s+['"]three['"]/g, `from '${relToThree}'`);
            fs.writeFileSync(dest, content, 'utf8');
        }
    }
    // Only copy the runtime Draco decoder files needed by GLTFLoader (skip unused encoder!)
    for (const dracoFile of ['draco_decoder.wasm', 'draco_wasm_wrapper.js', 'draco_decoder.js']) {
        const src = path.join(threeRoot, 'examples', 'jsm', 'libs', 'draco', dracoFile);
        if (fs.existsSync(src)) {
            copyFile(src, path.join(VENDOR, 'three', 'addons', 'libs', 'draco', dracoFile));
        }
    }

    // 2. GSAP
    copyFile(
        path.join(ROOT, 'node_modules', 'gsap', 'dist', 'gsap.min.js'),
        path.join(VENDOR, 'gsap', 'gsap.min.js')
    );

    // 3. Socket.IO Client (matching server 4.8.x)
    copyFile(
        path.join(ROOT, 'node_modules', 'socket.io-client', 'dist', 'socket.io.min.js'),
        path.join(VENDOR, 'socket.io', 'socket.io.min.js')
    );

    // Report total vendor size
    let totalBytes = 0;
    function walk(dir) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else totalBytes += fs.statSync(p).size;
        }
    }
    walk(VENDOR);
    console.log(`Synced offline vendor assets to public/vendor/ (${(totalBytes / 1024).toFixed(1)} KB).`);
}

main();
