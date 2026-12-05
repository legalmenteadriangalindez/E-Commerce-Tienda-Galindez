'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const eventPath = process.env.GITHUB_EVENT_PATH;

function fail(message) {
    console.error(message);
    process.exit(1);
}

function readEvent() {
    if (!eventPath) fail('GITHUB_EVENT_PATH no está definido.');
    try {
        return JSON.parse(fs.readFileSync(eventPath, 'utf8'));
    } catch {
        fail('No se pudo leer el evento de GitHub Actions.');
    }
}

function getDiffRange(event) {
    if (event.pull_request?.base?.sha) {
        return event.pull_request.base.sha + '...HEAD';
    }

    if (event.before && !/^0+$/.test(event.before)) {
        return event.before + '..HEAD';
    }

    fail('No se pudo determinar la revisión base para comprobar el formato.');
}

function getChangedFiles(range) {
    const result = spawnSync('git', ['diff', '--name-only', '--diff-filter=ACMR', '-z', range], {
        cwd: root,
        encoding: 'utf8',
    });

    if (result.status !== 0) fail(result.stderr || 'No se pudieron obtener los archivos modificados.');
    return result.stdout.split('\0').filter(Boolean);
}

function isPrettierTarget(file) {
    const normalized = file.replace(/\\/g, '/');
    const extension = path.extname(normalized);

    if (normalized.startsWith('.github/workflows/')) {
        return extension === '.yml' || extension === '.yaml';
    }

    if (/^(api|server|scripts|tests)\/.+\.js$/.test(normalized)) return true;
    if (/^public\/.+\.(js|css)$/.test(normalized)) return true;

    return !normalized.includes('/') && ['.js', '.json', '.md', '.yaml'].includes(extension);
}

function hasNormalizedEjs(file) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const normalized =
        source
            .replace(/\r\n?/g, '\n')
            .replace(/[\t ]+$/gm, '')
            .trimEnd() + '\n';
    if (source === normalized) return true;

    console.error('Revisar espacios/saltos de línea: ' + file);
    return false;
}

const event = readEvent();
const range = getDiffRange(event);
const changedFiles = getChangedFiles(range);
const ejsFiles = changedFiles.filter((file) => file.startsWith('views/') && file.endsWith('.ejs'));
const prettierFiles = changedFiles.filter(isPrettierTarget);

let failed = ejsFiles.some((file) => !hasNormalizedEjs(file));

if (prettierFiles.length > 0) {
    const result = spawnSync(
        process.execPath,
        [require.resolve('prettier/bin/prettier.cjs'), '--check', ...prettierFiles],
        { cwd: root, stdio: 'inherit' }
    );

    if (result.status !== 0) failed = true;
} else {
    console.log('No hay archivos aplicables a Prettier entre los cambios.');
}

if (failed) process.exit(1);
console.log('Formato validado únicamente para los archivos modificados.');
