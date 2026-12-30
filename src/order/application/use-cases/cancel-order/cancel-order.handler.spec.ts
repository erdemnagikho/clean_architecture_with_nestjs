import { EventPublisher } from '@nestjs/cqrs';
import { ApplicationExceptionCode } from '../../../../shared/domain/exceptions/application.exception';
import { Money } from '../../../../shared/domain/value-objects/money.vo';
import { OrderItem } from '../../../domain/entities/order-item.entity';
import { Order } from '../../../domain/entities/order.entity';
import { OrderCancelledEvent } from '../../../domain/events/order-cancelled.event';
import { ShippingAddress } from '../../../domain/value-objects/shipping-address.vo';
import { CancelOrderCommand } from './cancel-order.command';
import { CancelOrderHandler } from './cancel-order.handler';

const pendingOrder = () => {
  const order = Order.place(
    'customer-1',
    [OrderItem.create('product-1', 'Keyboard', Money.create(10), 1)],
    ShippingAddress.create({
      street: '123 Main St',
      city: 'San Francisco',
      state: 'CA',
      zipCode: '94101',
      country: 'US',
    }),
  );
  order.uncommit();
  return order;
};

describe('CancelOrderHandler', () => {
  const findById = jest.fn();
  const save = jest.fn();
  // commit() empties the array it publishes, so the mock keeps a copy.
  let published: object[];
  const publishAll = jest.fn();
  let handler: CancelOrderHandler;

  beforeEach(() => {
    jest.resetAllMocks();
    published = [];
    publishAll.mockImplementation((events: object[]) => {
      published.push(...events);
    });
    handler = new CancelOrderHandler(
      { findById, save } as never,
      new EventPublisher({ publishAll } as never),
    );
  });

  it('saves the cancelled order, then publishes the event once', async () => {
    const order = pendingOrder();
    findById.mockResolvedValue(order);

    await handler.execute(
      new CancelOrderCommand(order.id.getValue(), 'Changed my mind'),
    );

    expect(order.status.getValue()).toBe('cancelled');
    expect(publishAll).toHaveBeenCalledTimes(1);
    expect(published).toEqual([
      new OrderCancelledEvent(order.id.getValue(), 'customer-1'),
    ]);
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(
      publishAll.mock.invocationCallOrder[0],
    );
  });

  it('publishes nothing when the save fails', async () => {
    const order = pendingOrder();
    findById.mockResolvedValue(order);
    save.mockRejectedValue(new Error('connection lost'));

    await expect(
      handler.execute(
        new CancelOrderCommand(order.id.getValue(), 'Changed my mind'),
      ),
    ).rejects.toThrow('connection lost');
    expect(publishAll).not.toHaveBeenCalled();
  });

  it('rejects an unknown order', async () => {
    findById.mockResolvedValue(null);

    await expect(
      handler.execute(new CancelOrderCommand('missing', 'Changed my mind')),
    ).rejects.toMatchObject({ code: ApplicationExceptionCode.NOT_FOUND });
  });
});
