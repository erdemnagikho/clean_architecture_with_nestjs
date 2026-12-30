import { EventPublisher } from '@nestjs/cqrs';
import { ApplicationExceptionCode } from '../../../../shared/domain/exceptions/application.exception';
import { Money } from '../../../../shared/domain/value-objects/money.vo';
import { Order } from '../../../domain/entities/order.entity';
import { CatalogProduct } from '../../ports/product.port';
import { PlaceOrderCommand, PlaceOrderItemDto } from './place-order.command';
import { PlaceOrderHandler } from './place-order.handler';

const catalog: Record<string, CatalogProduct> = {
  keyboard: {
    id: 'keyboard',
    name: 'Mechanical Keyboard',
    price: Money.create(149.99, 'USD'),
  },
};

const command = (items: PlaceOrderItemDto[]) =>
  new PlaceOrderCommand(
    'customer-1',
    items,
    '123 Main St',
    'San Francisco',
    'CA',
    '94101',
    'US',
  );

describe('PlaceOrderHandler', () => {
  const save = jest.fn<Promise<void>, [Order]>();
  const customerExists = jest.fn<Promise<boolean>, [string]>();
  const publishAll = jest.fn();
  let handler: PlaceOrderHandler;

  beforeEach(() => {
    jest.resetAllMocks();
    save.mockResolvedValue();
    customerExists.mockResolvedValue(true);
    handler = new PlaceOrderHandler(
      { save } as never,
      { exists: customerExists },
      { findById: (id) => Promise.resolve(catalog[id] ?? null) },
      new EventPublisher({ publishAll } as never),
    );
  });

  it('prices the order from the catalog', async () => {
    await handler.execute(command([{ productId: 'keyboard', quantity: 2 }]));

    const order = save.mock.calls[0][0];
    expect(order.items[0].productName).toBe('Mechanical Keyboard');
    expect(order.items[0].unitPrice.getAmount()).toBe(149.99);
    expect(order.items[0].discount).toBeNull();
    expect(order.getTotal().getAmount()).toBe(299.98);
  });

  it('ignores prices and discounts smuggled in with the item', async () => {
    const tampered = {
      productId: 'keyboard',
      quantity: 1,
      productName: 'Free keyboard',
      unitPrice: 1,
      discount: 100,
    };

    await handler.execute(command([tampered]));

    expect(save.mock.calls[0][0].getTotal().getAmount()).toBe(149.99);
  });

  it('publishes the event only after the order is saved', async () => {
    await handler.execute(command([{ productId: 'keyboard', quantity: 1 }]));

    expect(publishAll).toHaveBeenCalledTimes(1);
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(
      publishAll.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['customer', false, 'keyboard'],
    ['product', true, 'missing'],
  ])('rejects an unknown %s', async (_, exists, productId) => {
    customerExists.mockResolvedValue(exists);

    await expect(
      handler.execute(command([{ productId, quantity: 1 }])),
    ).rejects.toMatchObject({ code: ApplicationExceptionCode.NOT_FOUND });
    expect(save).not.toHaveBeenCalled();
  });
});
