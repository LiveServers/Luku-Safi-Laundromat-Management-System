import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createTestDatabase } from './support/prepare-postgres.mjs';
import jwt from 'jsonwebtoken';

const require = createRequire(import.meta.url);
const tokens = {};
let database, appPool, server;

beforeAll(async () => {
  database = await createTestDatabase();
  for (const role of ['owner', 'attendant']) {
    const { rows: [user] } = await database.pool.query(
      'INSERT INTO users (email, name, password, role) VALUES ($1, $2, $3, $2) RETURNING id',
      [`${role}@example.com`, role, 'unused-test-password'],
    );
    tokens[role] = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
  }
  appPool = require('../config/database').pool;
  const app = require('../index');
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
});

afterAll(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  await appPool?.end();
  await database?.close();
});

function request(path, role, method = 'GET', body) {
  const headers = role ? { Authorization: `Bearer ${tokens[role]}` } : {};
  if (body) headers['Content-Type'] = 'application/json';
  return fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
    headers, method, body: JSON.stringify(body),
  });
}

async function status(...args) {
  const response = await request(...args);
  await response.arrayBuffer();
  return response.status;
}

test.each(['monthly-report', 'period-report'])('%s is available only to owners', async report => {
  const path = `analytics/${report}?month=1&year=2026`;
  expect(await status(path, 'owner')).toBe(200);
  expect(await status(path, 'attendant')).toBe(403);
  expect(await status(path)).toBe(401);
});

test.each([
  'dashboard?location_id=invalid',
  'revenue-chart?location_id=invalid',
  'expenses-chart?location_id=invalid',
  'monthly-report?year=2026',
  'monthly-report?month=13&year=2026',
  'period-report?year=2026&quarter=9',
  'period-report?year=2026&half=3',
  'period-report?year=2026&month=0',
  'period-report?year=2026&period=unknown',
])('owner analytics rejects invalid filters on %s', async path => {
  expect(await status(`analytics/${path}`, 'owner')).toBe(400);
});

test('owner dashboard filters by location and attendant dashboard returns only operational data', async () => {
  const { rows: [first, second] } = await database.pool.query(
    'SELECT id FROM locations ORDER BY id LIMIT 2',
  );
  const { rows: [firstOrder, secondOrder] } = await database.pool.query(
    `INSERT INTO orders (location_id, service_type, total_amount, payment_status)
     VALUES ($1, 'Laundry', 100, 'paid'), ($2, 'Laundry', 150, 'paid')
     RETURNING id`,
    [first.id, second.id],
  );

  try {
    const path = `analytics/dashboard?location_id=${first.id}`;
    const owner = await request(path, 'owner');
    expect(owner.status).toBe(200);
    expect(await owner.json()).toMatchObject({
      totalRevenue: 100, totalExpenses: 0, profit: 100, totalOrders: 1, totalCustomers: 0,
      pendingOrders: 1, recentOrders: [{ id: firstOrder.id }],
    });

    const allLocations = await request('analytics/dashboard', 'owner');
    expect(allLocations.status).toBe(200);
    expect(await allLocations.json()).toMatchObject({ totalRevenue: 250, totalOrders: 2 });

    const attendant = await request(path, 'attendant');
    expect(attendant.status).toBe(200);
    const data = await attendant.json();
    expect(Object.keys(data).sort()).toEqual(['pendingOrders', 'recentOrders']);
    expect(data.pendingOrders).toBe(2);
    expect(data.recentOrders.map(order => order.id).sort()).toEqual([firstOrder.id, secondOrder.id].sort());
  } finally {
    await database.pool.query('DELETE FROM orders WHERE id = ANY($1)', [[firstOrder.id, secondOrder.id]]);
  }
});

test.each([
  'analytics/revenue-chart',
  'analytics/expenses-chart',
  'expenses',
  'expenses/summary?month=1&year=2026',
  'services/all',
])('%s is available only to owners', async path => {
  expect(await status(path, 'attendant')).toBe(403);
  expect(await status(path, 'owner')).toBe(200);
});

test.each([
  ['POST', 'expenses'],
  ['PUT', `expenses/${randomUUID()}`],
  ['DELETE', `expenses/${randomUUID()}`],
  ['POST', 'services'],
  ['PUT', `services/${randomUUID()}`],
  ['PATCH', `services/${randomUUID()}/toggle`],
  ['DELETE', `orders/${randomUUID()}`],
  ['GET', 'auth/users'],
  ['POST', 'auth/add-user'],
])('%s %s denies attendants', async (method, path) => {
  expect(await status(path, 'attendant', method, method === 'GET' ? undefined : {})).toBe(403);
});

test('attendants can look up active services and create customers and orders', async () => {
  for (const path of ['services', 'locations', 'memberships/plans', 'customers', 'orders']) {
    expect(await status(path, 'attendant')).toBe(200);
  }
  const customer = await request('customers', 'attendant', 'POST', { name: 'Test customer' });
  expect(customer.status).toBe(201);
  const { id: customerId } = await customer.json();
  expect(await status(`memberships/customer/${customerId}`, 'attendant')).toBe(200);
  expect(await status(`customers/${customerId}/history`, 'attendant')).toBe(200);
  expect(await status(`customers/${customerId}`, 'attendant', 'PUT', { name: 'Updated customer' })).toBe(200);
  const { rows: [location] } = await database.pool.query('SELECT id FROM locations LIMIT 1');
  const orderData = {
    customer_id: customerId, location_id: location.id, service_type: 'Laundry', order_date: '2026-01-01',
    total_amount: 100, payment_status: 'pending', status: 'received',
  };
  const order = await request('orders', 'attendant', 'POST', orderData);
  expect(order.status).toBe(201);
  const { id: orderId } = await order.json();
  expect(await status(`orders/${orderId}`, 'attendant')).toBe(200);
  expect(await status(`orders/${orderId}`, 'attendant', 'PUT', {
    ...orderData, status: 'processing',
  })).toBe(200);
});

test('owners can manage expenses, services, and staff', async () => {
  const expense = { category: 'Supplies', description: 'Detergent', amount: 100, date: '2026-01-01' };
  const createdExpense = await request('expenses', 'owner', 'POST', expense);
  expect(createdExpense.status).toBe(201);
  const expensePath = `expenses/${(await createdExpense.json()).id}`;
  expect(await status(expensePath, 'owner', 'PUT', { ...expense, amount: 200 })).toBe(200);
  expect(await status(expensePath, 'owner', 'DELETE')).toBe(200);

  const createdService = await request('services', 'owner', 'POST', { display_name: 'Test wash' });
  expect(createdService.status).toBe(201);
  const servicePath = `services/${(await createdService.json()).id}`;
  expect(await status(servicePath, 'owner', 'PUT', { display_name: 'Updated wash' })).toBe(200);
  expect(await status(`${servicePath}/toggle`, 'owner', 'PATCH')).toBe(200);
  expect(await status('auth/users', 'owner')).toBe(200);
});

test('attendants can generate, download, and list receipts and owners can delete orders', async () => {
  const { rows: [location] } = await database.pool.query('SELECT id FROM locations LIMIT 1');
  const { rows: [customer] } = await database.pool.query(
    "INSERT INTO customers (name, location_id) VALUES ('Receipt customer', $1) RETURNING id",
    [location.id],
  );
  const { rows: [order] } = await database.pool.query(
    `INSERT INTO orders (location_id, customer_id, service_type, subtotal, total_amount)
     VALUES ($1, $2, 'Laundry', 100, 100) RETURNING id`,
    [location.id, customer.id],
  );
  const generated = await request('receipts/generate', 'attendant', 'POST', { orderId: order.id });
  expect(generated.status).toBe(200);
  const { filename, orderCount } = await generated.json();
  try {
    expect(orderCount).toBe(1);
    const downloaded = await request(`receipts/download/${filename}`, 'attendant');
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get('content-type')).toBe('application/pdf');
    expect((await downloaded.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect(await status(`receipts/history/${customer.id}`, 'attendant')).toBe(200);
  } finally {
    await unlink(new URL(`../receipts/${filename}`, import.meta.url));
  }

  expect(await status(`orders/${order.id}`, 'owner', 'DELETE')).toBe(200);
});
