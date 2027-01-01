import { z } from 'zod';

export const dashboardSchema = z.object({
  totalRevenue: z.number().optional(),
  totalExpenses: z.number().optional(),
  profit: z.number().optional(),
  totalOrders: z.number().optional(),
  totalCustomers: z.number().optional(),
  pendingOrders: z.number(),
  recentOrders: z.array(z.object({
    id: z.uuid(),
    service_type: z.string(),
    status: z.string().nullable(),
    total_amount: z.number(),
    created_at: z.string().nullable(),
    customers: z.object({ name: z.string() }).nullable(),
  })),
});

export const ownerDashboardSchema = dashboardSchema.required({
  totalRevenue: true,
  totalExpenses: true,
  profit: true,
  totalOrders: true,
  totalCustomers: true,
});

export const revenueChartSchema = z.array(z.object({ month: z.string(), revenue: z.number() }));
export const expensesChartSchema = z.array(z.object({ category: z.string(), amount: z.number() }));
