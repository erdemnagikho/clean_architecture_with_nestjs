import { DomainException } from '../../../shared/domain/exceptions/domain.exception';
import { Money } from '../../../shared/domain/value-objects/money.vo';
import { OrderCancelledEvent } from '../events/order-cancelled.event';
import { OrderConfirmedEvent } from '../events/order-confirmed.event';
import { OrderPlacedEvent } from '../events/order-placed.event';
import { ShippingAddress } from '../value-objects/shipping-address.vo';
import { OrderItem } from './order-item.entity';
import { Order } from './order.entity';

const address = ShippingAddress.create({
  street: '123 Main St',
  city: 'San Francisco',
  state: 'CA',
  zipCode: '94101',
  country: 'US',
});

const placeOrder = () =>
  Order.place(
    'customer-1',
    [
      OrderItem.create('product-1', 'Keyboard', Money.create(149.99), 2),
      OrderItem.create('product-2', 'Mouse', Money.create(25.5), 1),
    ],
    address,
  );

describe('Order', () => {
  it('starts as pending, totals its items and records OrderPlacedEvent', () => {
    const order = placeOrder();

    expect(order.status.getValue()).toBe('pending');
    expect(order.getTotal().getAmount()).toBe(325.48);
    expect(order.getItemCount()).toBe(3);
    expect(order.getUncommittedEvents()).toEqual([
      new OrderPlacedEvent(order.id.getValue(), 'customer-1'),
    ]);
  });

  it('cannot be placed without items', () => {
    expect(() => Order.place('customer-1', [], address)).toThrow(
      DomainException,
    );
  });

  it('follows pending -> confirmed -> shipped -> delivered', () => {
    const order = placeOrder();

    order.confirm();
    expect(order.getUncommittedEvents().at(-1)).toBeInstanceOf(
      OrderConfirmedEvent,
    );
    order.ship(' TRK-1 ');
    expect(order.trackingNumber).toBe('TRK-1');
    order.deliver();
    expect(order.status.getValue()).toBe('delivered');
  });

  it('rejects skipping a step', () => {
    expect(() => placeOrder().ship('TRK-1')).toThrow(DomainException);
    expect(() => placeOrder().deliver()).toThrow(DomainException);
  });

  it('cannot be cancelled once shipped', () => {
    const order = placeOrder();
    order.confirm();
    order.ship('TRK-1');

    expect(() => order.cancel('Changed my mind')).toThrow(DomainException);
    expect(order.status.getValue()).toBe('shipped');
  });

  it('requires a cancellation reason', () => {
    expect(() => placeOrder().cancel('  ')).toThrow(DomainException);
  });

  it('only records the cancel event, leaving publishing to the caller', () => {
    const order = placeOrder();
    order.uncommit();

    order.cancel('Changed my mind');

    expect(order.getUncommittedEvents()).toEqual([
      new OrderCancelledEvent(order.id.getValue(), 'customer-1'),
    ]);
  });
});
