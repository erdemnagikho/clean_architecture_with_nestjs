import { EventPublisher } from '@nestjs/cqrs';
import { Money } from '../../../../shared/domain/value-objects/money.vo';
import { Payment } from '../../../domain/entities/payment.entity';
import { PaymentCompletedEvent } from '../../../domain/events/payment-completed.event';
import { ConfirmPaymentCommand } from './confirm-payment.command';
import { ConfirmPaymentHandler } from './confirm-payment.handler';

describe('ConfirmPaymentHandler', () => {
  const save = jest.fn();
  // commit() empties the array it publishes, so the mock keeps a copy.
  let published: object[];
  const publishAll = jest.fn();

  beforeEach(() => {
    jest.resetAllMocks();
    published = [];
    publishAll.mockImplementation((events: object[]) => {
      published.push(...events);
    });
  });

  it('completes the payment once, even if Stripe repeats the webhook', async () => {
    const payment = Payment.initiate('order-1', Money.create(149.99));
    payment.startCheckout();
    const handler = new ConfirmPaymentHandler(
      { findById: () => Promise.resolve(payment), save } as never,
      new EventPublisher({ publishAll } as never),
    );
    const command = new ConfirmPaymentCommand(payment.id.getValue(), 'pi_1');

    await handler.execute(command);
    await handler.execute(command);

    expect(payment.isSucceeded()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(publishAll).toHaveBeenCalledTimes(1);
    expect(published).toEqual([
      new PaymentCompletedEvent(payment.id.getValue(), 'order-1', 'pi_1'),
    ]);
  });
});
