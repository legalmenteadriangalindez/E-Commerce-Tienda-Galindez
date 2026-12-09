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

    assert.ok(service.includes("const filter = { estado: 'Activo' };"));
    assert.ok(service.includes('return repository.listActive(filter, query);'));
    assert.ok(service.includes('async function listForAdmin(query = {})'));
    assert.ok(service.includes('return repository.listAll(query);'));
    assert.ok(repository.includes('async function listActive(filter, query = {})'));
    assert.ok(repository.includes('async function listAll(query = {})'));
    assert.ok(repository.includes('Userdb.countDocuments({})'));
    assert.ok(repository.includes('Userdb.find({})'));
    assert.ok(repository.includes('    listActive,'));
    assert.ok(repository.includes('    listAll,'));
});

test('desactivar conserva el documento y solo cambia su estado', () => {
    const repository = read('server/business/userRepository.js');
    const service = read('server/business/userService.js');
    const pageController = read('server/controller/pages/renderUsers.js');

    assert.ok(
        repository.includes(
            "return Userdb.findByIdAndUpdate(id, { $set: { estado: 'Inactivo' } }, { returnDocument: 'after' });"
        )
    );
    assert.ok(service.includes('await repository.deactivate(id)'));
    assert.ok(pageController.includes('await users.remove(req.params.id, req.usuarioActual)'));
    assert.ok(pageController.includes('await users.listForAdmin({ page: req.query.page, limit: 10 })'));
    assert.ok(!repository.includes('findByIdAndDelete'));
    assert.ok(!repository.includes('findOneAndDelete'));
    assert.ok(!repository.includes('deleteOne'));
    assert.ok(!repository.includes('deleteMany'));
});

test('la tabla mantiene visible el estado y distingue las cuentas inactivas', () => {
    const view = read('views/admin/users/read_users.ejs');

    assert.ok(view.includes('<th scope="col">estado</th>'));
    assert.ok(view.includes('<td data-label="Estado"><%= user.estado %></td>'));
    assert.ok(view.includes('<span class="text-muted">Inactivo</span>'));
    assert.ok(view.includes('No hay usuarios registrados.'));
});
