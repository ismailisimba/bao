// Runs `node --check` across all plain-JS source files in shared/, server/, public/js/, scripts/, and tests/.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['shared', 'server', 'public/js', 'scripts', 'tests'];
const files = [];

function collect(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'vendor') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) collect(full);
        else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) files.push(full);
    }
}

for (const d of DIRS) collect(path.join(ROOT, d));

let failed = 0;
for (const file of files) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
        failed++;
        console.error(`Syntax error in ${path.relative(ROOT, file)}:\n${err.stderr?.toString() || err.message}`);
    }
}

if (failed > 0) {
    console.error(`${failed} file(s) failed syntax check.`);
    process.exit(1);
}
console.log(`Syntax check passed for ${files.length} JS files.`);
