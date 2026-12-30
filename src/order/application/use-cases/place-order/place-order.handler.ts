import { CommandHandler, EventPublisher, ICommandHandler } from '@nestjs/cqrs';
import { PlaceOrderCommand } from './place-order.command';
import { Inject } from '@nestjs/common';
import { ORDER_REPOSITORY, OrderRepository } from '../../../application/ports/order.repository.port';
import { OrderItem } from '../../../domain/entities/order-item.entity';
import { ShippingAddress } from '../../../domain/value-objects/shipping-address.vo';
import { Order } from '../../../domain/entities/order.entity';
import { CUSTOMER, CustomerPort } from '../../ports/customer.port';
import { PRODUCT, ProductPort } from '../../ports/product.port';
import {
    ApplicationException,
    ApplicationExceptionCode,
} from '../../../../shared/domain/exceptions/application.exception';

@CommandHandler(PlaceOrderCommand)
export class PlaceOrderHandler implements ICommandHandler<PlaceOrderCommand> {
    constructor(
        @Inject(ORDER_REPOSITORY)
        private readonly orderRepository: OrderRepository,
        @Inject(CUSTOMER)
        private readonly customer: CustomerPort,
        @Inject(PRODUCT)
        private readonly product: ProductPort,
        private readonly eventPublisher: EventPublisher,
    ) { }

    async execute(command: PlaceOrderCommand): Promise<any> {
        const customerExists = await this.customer.exists(command.customerId);
        if (!customerExists) {
            throw new ApplicationException(
                `Customer with id ${command.customerId} not found`,
                ApplicationExceptionCode.NOT_FOUND,
            );
        }

        // Name and price come from the catalog, never from the request.
        const items: OrderItem[] = [];
        for (const item of command.items) {
            const product = await this.product.findById(item.productId);
            if (!product) {
                throw new ApplicationException(
                    `Product with id ${item.productId} not found`,
                    ApplicationExceptionCode.NOT_FOUND,
                );
            }

            items.push(
                OrderItem.create(
                    product.id,
                    product.name,
                    product.price,
                    item.quantity,
                ),
            );
        }

        const shippingAddress = ShippingAddress.create({
            street: command.shippingStreet,
            city: command.shippingCity,
            state: command.shippingState,
            zipCode: command.shippingZipCode,
            country: command.shippingCountry,
        });

        const order = this.eventPublisher.mergeObjectContext(
            Order.place(command.customerId, items, shippingAddress),
        );

        await this.orderRepository.save(order);

        order.commit();
    }
}