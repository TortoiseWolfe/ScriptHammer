import { describe, it, expect } from 'vitest';
import { effectiveCaptureStatus } from '../../supabase/functions/_shared/paypal';

/**
 * A PayPal capture response is an ORDER whose own status reads COMPLETED even when PayPal is
 * still holding the funds; the hold is on `purchase_units[].payments.captures[].status` (#1349).
 * Reading the order's status alone recorded a held capture as paid.
 */
function response(orderStatus: string, captureStatuses: string[]) {
  return {
    id: '5O190127TN364715T',
    status: orderStatus,
    purchase_units: [
      {
        payments: {
          captures: captureStatuses.map((status, i) => ({
            id: `CAP${i}`,
            status,
            ...(status === 'PENDING'
              ? { status_details: { reason: 'ECHECK' } }
              : {}),
          })),
        },
      },
    ],
  };
}

describe('effectiveCaptureStatus', () => {
  it('reads a held capture as PENDING although the order says COMPLETED', () => {
    expect(effectiveCaptureStatus(response('COMPLETED', ['PENDING']))).toBe(
      'PENDING'
    );
  });

  it('reads a settled capture as COMPLETED', () => {
    expect(effectiveCaptureStatus(response('COMPLETED', ['COMPLETED']))).toBe(
      'COMPLETED'
    );
  });

  it('is COMPLETED only when every capture is', () => {
    expect(
      effectiveCaptureStatus(response('COMPLETED', ['COMPLETED', 'PENDING']))
    ).toBe('PENDING');
    expect(
      effectiveCaptureStatus(response('COMPLETED', ['COMPLETED', 'COMPLETED']))
    ).toBe('COMPLETED');
  });

  it('reports a capture that is neither COMPLETED nor PENDING as it is', () => {
    expect(effectiveCaptureStatus(response('COMPLETED', ['DECLINED']))).toBe(
      'DECLINED'
    );
  });

  it('falls back to the order status when the response carries no captures', () => {
    expect(effectiveCaptureStatus({ status: 'COMPLETED' })).toBe('COMPLETED');
    expect(effectiveCaptureStatus({ status: 'PENDING' })).toBe('PENDING');
    expect(
      effectiveCaptureStatus({
        status: 'COMPLETED',
        purchase_units: [{ payments: {} }],
      })
    ).toBe('COMPLETED');
  });

  it('does not throw on a malformed body', () => {
    expect(effectiveCaptureStatus(null)).toBe('');
    expect(effectiveCaptureStatus({ purchase_units: 'x' })).toBe('');
    expect(
      effectiveCaptureStatus({ status: 'COMPLETED', purchase_units: [null] })
    ).toBe('COMPLETED');
  });
});
