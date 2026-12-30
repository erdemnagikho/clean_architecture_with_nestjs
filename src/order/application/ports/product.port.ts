import { Money } from "../../../shared/domain/value-objects/money.vo";

export const PRODUCT = Symbol('PRODUCT');

export interface CatalogProduct {
    id: string;
    name: string;
    price: Money;
}

export interface ProductPort {
    findById(productId: string): Promise<CatalogProduct | null>;
}