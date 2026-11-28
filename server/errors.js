/** An error with an HTTP status and machine-readable code the client can act on. */
export class AppError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new AppError(400, 'VALIDATION', msg, details);
export const notFound = (msg = 'Not found') => new AppError(404, 'NOT_FOUND', msg);
export const conflict = (code, msg, details) => new AppError(409, code, msg, details);

/** Map Postgres constraint errors raised inside a transaction to friendly conflicts. */
export function translateDbError(err) {
  if (err instanceof AppError) return err;
  const msg = String(err?.message || '');
  if (err?.code === '23505' && err.constraint === 'slot_claims_pkey') return conflict('SLOT_TAKEN', 'One or more of those court hours was just taken.');
  if (err?.code === '23505' && err.constraint === 'uq_active_registration') {
    return conflict('DUPLICATE_REGISTRATION', 'This mobile number already has an active request for this session.');
  }
  if (msg.includes('SESSION_FULL')) return conflict('SESSION_FULL', 'This session is full.');
  if (msg.includes('OUT_OF_STOCK')) return conflict('OUT_OF_STOCK', 'Not enough equipment in stock.');
  return err;
}
