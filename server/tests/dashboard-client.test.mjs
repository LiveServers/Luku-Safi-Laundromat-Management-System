import { afterEach, expect, test, vi } from 'vitest';
import { loadDashboard } from '../../frontend/lib/contracts/dashboard/client';

const location = '78a37540-1c45-4ddc-9e55-be2b976add00';
const dashboard = { pendingOrders: 0, recentOrders: [] };

afterEach(() => vi.unstubAllGlobals());

test('owner requests use the same filter for the dashboard and charts when switching locations', async () => {
  const ownerDashboard = {
    ...dashboard, totalRevenue: 0, totalExpenses: 0, profit: 0, totalOrders: 0, totalCustomers: 0,
  };
  const fetch = vi.fn(async url => Response.json(url.includes('/dashboard') ? ownerDashboard : []));
  vi.stubGlobal('fetch', fetch);

  for (const selection of ['all', location, 'all']) {
    await loadDashboard('token', 'owner', selection, new AbortController().signal);
  }

  const routes = ['dashboard', 'revenue-chart', 'expenses-chart'];
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(
    ['', `?location_id=${location}`, ''].flatMap(query => routes.map(route => `/api/analytics/${route}${query}`)),
  );
});

test('a superseded owner response is discarded even if its fetch completes', async () => {
  const aggregate = {
    ...dashboard, totalRevenue: 250, totalExpenses: 10, profit: 240, totalOrders: 2, totalCustomers: 2,
  };
  let completePrevious;
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (!url.includes('/dashboard')) return Response.json([]);
    if (!url.includes('?')) return Response.json(aggregate);
    return new Promise(resolve => { completePrevious = resolve; });
  }));

  const controller = new AbortController();
  const previous = loadDashboard('token', 'owner', location, controller.signal);
  controller.abort();
  const discarded = expect(previous).rejects.toMatchObject({ name: 'AbortError' });

  await expect(loadDashboard('token', 'owner', 'all', new AbortController().signal))
    .resolves.toMatchObject({ dashboard: aggregate });
  completePrevious(Response.json({ ...aggregate, totalRevenue: 100, totalOrders: 1 }));
  await discarded;
});

test.each([
  () => Response.json({ ...dashboard, recentOrders: {} }),
  () => new Response(null, { status: 500 }),
])('invalid or failed dashboard responses reject instead of returning fallback totals', async response => {
  vi.stubGlobal('fetch', vi.fn(async () => response()));
  await expect(loadDashboard('token', 'attendant', 'all', new AbortController().signal)).rejects.toThrow();
});

test('one failed chart preserves the dashboard and the other chart', async () => {
  const ownerDashboard = {
    ...dashboard, totalRevenue: 0, totalExpenses: 0, profit: 0, totalOrders: 0, totalCustomers: 0,
  };
  const expenses = [{ category: 'Supplies', amount: 20 }];
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (url.includes('/revenue-chart')) return new Response(null, { status: 500 });
    return Response.json(url.includes('/expenses-chart') ? expenses : ownerDashboard);
  }));

  await expect(loadDashboard('token', 'owner', 'all', new AbortController().signal))
    .resolves.toEqual({ dashboard: ownerDashboard, revenue: null, expenses });
});
