import { Inject, Injectable } from '@nestjs/common';
import { CatalogProduct, ProductPort } from '../../application/ports/product.port';
import {
    PRODUCT_REPOSITORY,
    ProductRepository,
} from '../../../product/application/ports/product.repository.port';
import { ProductId } from '../../../product/domain/value-objects/product-id.vo';

@Injectable()
export class ProductAdapter implements ProductPort {
    constructor(
        @Inject(PRODUCT_REPOSITORY)
        private readonly productRepository: ProductRepository,
    ) { }

    async findById(productId: string): Promise<CatalogProduct | null> {
        const product = await this.productRepository.findById(
            new ProductId(productId),
        );
        if (!product) return null;

        return {
            id: product.id.getValue(),
            name: product.name,
            price: product.price,
        };
    }
}