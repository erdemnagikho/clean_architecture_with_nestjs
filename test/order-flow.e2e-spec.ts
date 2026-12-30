import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { CUSTOMER_REPOSITORY } from '../src/customers/application/ports/customer.repository.port';
import { NOTIFICATION_SERVICE } from '../src/customers/application/ports/notification.port';
import { Customer } from '../src/customers/domain/entities/customer.entity';
import { ORDER_REPOSITORY } from '../src/order/application/ports/order.repository.port';
import { Order } from '../src/order/domain/entities/order.entity';
import { PAYMENT_REPOSITORY } from '../src/payment/application/ports/payment.repository.port';
import { Payment } from '../src/payment/domain/entities/payment.entity';
import { PAYMENT_GATEWAY } from '../src/payment/ports/payment-gateway.port';
import { PRODUCT_REPOSITORY } from '../src/product/application/ports/product.repository.port';
import { Product } from '../src/product/domain/entities/product.entity';
import { UniqueId } from '../src/shared/domain/value-objects/unique-id.vo';
import { MONGO_DB } from '../src/shared/infrastructure/database/mongodb/mongo.provider';
import { DRIZZLE } from '../src/shared/infrastructure/database/postgres/drizzle.provider';
import { ApplicationExceptionFilter } from '../src/shared/infrastructure/filters/application-exception.filter';
import { DomainExceptionFilter } from '../src/shared/infrastructure/filters/domain-exception.filter';

/**
 * Drives the real HTTP layer, buses, handlers and saga. Only the outbound
 * ports (databases, Stripe, email) are replaced, so no Docker is needed.
 */
describe('Order flow (e2e)', () => {
  let app: INestApplication<App>;
  let customer: Customer;
  let product: Product;

  const orders = new Map<string, Order>();
  const payments = new Map<string, Payment>();
  const createCheckoutSession = jest.fn();
  const sendNotification = jest.fn();

  const orderBody = (item: object) => ({
    customerId: customer.getId().getValue(),
    items: [{ productId: product.id.getValue(), quantity: 2, ...item }],
    shippingStreet: '123 Main St',
    shippingCity: 'San Francisco',
    shippingState: 'CA',
    shippingZipCode: '94101',
    shippingCountry: 'US',
  });

  const placeOrder = async (item: object = {}) => {
    await request(app.getHttpServer())
      .post('/orders')
      .send(orderBody(item))
      .expect(201);
    return [...orders.keys()].at(-1)!;
  };

  const getOrder = async (id: string) =>
    (await request(app.getHttpServer()).get(`/orders/${id}`).expect(200))
      .body as { status: string; totalAmount: number };

  beforeEach(async () => {
    process.env.ADMIN_USER_ID = 'admin';
    jest.resetAllMocks();
    orders.clear();
    payments.clear();
    createCheckoutSession.mockResolvedValue({
      url: 'https://checkout.test/session',
      sessionId: 'cs_1',
    });

    customer = Customer.reconstitute({
      id: new UniqueId(),
      email: { getValue: () => 'john@example.com' } as never,
      firstName: 'John',
      lastName: 'Doe',
      phone: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    product = Product.create('Keyboard', '', 'KB-1', 149.99, 'USD', 10);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DRIZZLE)
      .useValue({})
      .overrideProvider(MONGO_DB)
      .useValue({ collection: () => ({}) })
      .overrideProvider(CUSTOMER_REPOSITORY)
      .useValue({
        findById: (id: UniqueId) =>
          Promise.resolve(id.equals(customer.getId()) ? customer : null),
      })
      .overrideProvider(PRODUCT_REPOSITORY)
      .useValue({
        findById: (id: UniqueId) =>
          Promise.resolve(id.equals(product.id) ? product : null),
      })
      .overrideProvider(ORDER_REPOSITORY)
      .useValue({
        save: (order: Order) => {
          orders.set(order.id.getValue(), order);
          return Promise.resolve();
        },
        findById: (id: UniqueId) =>
          Promise.resolve(orders.get(id.getValue()) ?? null),
      })
      .overrideProvider(PAYMENT_REPOSITORY)
      .useValue({
        save: (payment: Payment) => {
          payments.set(payment.id.getValue(), payment);
          return Promise.resolve();
        },
        findById: (id: UniqueId) =>
          Promise.resolve(payments.get(id.getValue()) ?? null),
        findByOrderId: () => Promise.resolve(null),
      })
      .overrideProvider(PAYMENT_GATEWAY)
      .useValue({
        createCheckoutSession,
        constructWebhookEvent: (payload: Buffer) =>
          JSON.parse(payload.toString()) as unknown,
      })
      .overrideProvider(NOTIFICATION_SERVICE)
      .useValue({ sendNotification })
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({
      rawBody: true,
      logger: false,
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    app.useGlobalFilters(
      new ApplicationExceptionFilter(),
      new DomainExceptionFilter(),
    );
    await app.init();
  });

  afterEach(() => app.close());

  it('charges the catalog price even if the client sends its own', async () => {
    const orderId = await placeOrder({ unitPrice: 1, discount: 299 });
    expect((await getOrder(orderId)).totalAmount).toBe(299.98);

    await request(app.getHttpServer())
      .post('/payments')
      .send({ orderId })
      .expect(201);

    const [lines] = createCheckoutSession.mock.calls[0] as [
      { unitAmount: { toCents(): number }; quantity: number }[],
    ];
    expect(lines[0].unitAmount.toCents()).toBe(14999);
    expect(lines[0].quantity).toBe(2);
  });

  it('confirms the order through the saga when the payment completes', async () => {
    const orderId = await placeOrder();
    await request(app.getHttpServer()).post('/payments').send({ orderId });
    const [paymentId] = [...payments.keys()];

    await request(app.getHttpServer())
      .post('/payments/webhook')
      .send({
        type: 'checkout.session.completed',
        data: { object: { metadata: { paymentId }, payment_intent: 'pi_1' } },
      })
      .expect(201);
    await new Promise((resolve) => setImmediate(resolve));

    expect((await getOrder(orderId)).status).toBe('confirmed');
  });

  it('cancels an order and notifies the customer once', async () => {
    const orderId = await placeOrder();
    sendNotification.mockClear();

    await request(app.getHttpServer())
      .patch(`/orders/${orderId}/cancel`)
      .send({ reason: 'Changed my mind' })
      .expect(200);

    expect((await getOrder(orderId)).status).toBe('cancelled');
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for a product that is not in the catalog', async () => {
    await request(app.getHttpServer())
      .post('/orders')
      .send(orderBody({ productId: new UniqueId().getValue() }))
      .expect(404);
  });
});
