const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

function read(relativePath) {
    return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

test('la lista administrativa incluye usuarios activos e inactivos', () => {
    const service = read('server/business/userService.js');
    const repository = read('server/business/userRepository.js');

    assert.match(
        service,
        /const filter = \{ estado: ['"]Activo['"] \};\s*return repository\.listActive\(filter, query\)/
    );
    assert.match(
        service,
        /async function listForAdmin\(query = \{\}\)\s*\{\s*return repository\.listAll\(query\)/
    );
    assert.match(repository, /async function listActive\(filter, query = \{\}\)/);
    assert.match(repository, /async function listAll\(query = \{\}\)/);
    assert.match(repository, /Userdb\.countDocuments\(\{\}\)/);
    assert.match(repository, /Userdb\.find\(\{\}\)/);
    assert.match(repository, /    listActive,/);
    assert.match(repository, /    listAll,/);
});

test('desactivar conserva el documento y solo cambia su estado', () => {
    const repository = read('server/business/userRepository.js');
    const service = read('server/business/userService.js');
    const pageController = read('server/controller/pages/renderUsers.js');

    assert.match(
        repository,
        /Userdb\.findByIdAndUpdate\(id, \{ \$set: \{ estado: ['"]Inactivo['"] \} \}, \{ returnDocument: ['"]after['"] \} \)/
    );
    assert.match(service, /await repository\.deactivate\(id\)/);
    assert.match(pageController, /await users\.remove\(req\.params\.id, req\.usuarioActual\)/);
    assert.match(
        pageController,
        /await users\.listForAdmin\(\{ page: req\.query\.page, limit: 10 \}\)/
    );
    assert.doesNotMatch(repository, /findByIdAndDelete|findOneAndDelete|deleteOne|deleteMany/);
});

test('la tabla mantiene visible el estado y distingue las cuentas inactivas', () => {
    const view = read('views/admin/users/read_users.ejs');

    assert.match(view, /<th scope="col">estado<\/th>/);
    assert.match(view, /<td data-label="Estado"><%= user\.estado %><\/td>/);
    assert.match(view, /else \{ %>\s*<span class="text-muted">Inactivo<\/span>/);
    assert.match(view, /No hay usuarios registrados\./);
});
