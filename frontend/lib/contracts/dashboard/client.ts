import { dashboardSchema, expensesChartSchema, ownerDashboardSchema, revenueChartSchema } from './schema';

export const ALL_LOCATIONS = 'all';

export async function loadDashboard(token: string, role: string, location: string, signal: AbortSignal) {
  const isOwner = role === 'owner';
  const query = isOwner && location !== ALL_LOCATIONS
    ? `?${new URLSearchParams({ location_id: location })}`
    : '';

  async function read(path: string): Promise<unknown> {
    const response = await fetch(`/api/analytics/${path}${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!response.ok) throw new Error('Dashboard request failed');
    return response.json();
  }

  const [dashboard, revenue, expenses] = await Promise.all([
    read('dashboard'),
    isOwner ? read('revenue-chart').then(data => revenueChartSchema.parse(data)).catch(() => null) : [],
    isOwner ? read('expenses-chart').then(data => expensesChartSchema.parse(data)).catch(() => null) : [],
  ]);
  signal.throwIfAborted();

  return {
    dashboard: (isOwner ? ownerDashboardSchema : dashboardSchema).parse(dashboard),
    revenue,
    expenses,
  };
}
