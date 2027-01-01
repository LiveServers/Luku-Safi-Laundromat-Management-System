const { z } = require('zod');

const locationIdSchema = z.uuid().optional();
const locationQuerySchema = z.object({ location_id: locationIdSchema });
const monthSchema = z.string().regex(/^(0?[1-9]|1[0-2])$/);

const monthlyReportQuerySchema = locationQuerySchema.extend({
  month: monthSchema,
  year: z.string().regex(/^[1-9]\d{3}$/),
});

const periodReportQuerySchema = monthlyReportQuerySchema.extend({
  period: z.enum(['monthly', 'quarterly', 'semi_annual', 'annual']).default('monthly'),
  month: monthSchema.optional(),
  quarter: z.enum(['1', '2', '3', '4']).optional(),
  half: z.enum(['1', '2']).optional(),
});

module.exports = { locationIdSchema, locationQuerySchema, monthlyReportQuerySchema, periodReportQuerySchema };
