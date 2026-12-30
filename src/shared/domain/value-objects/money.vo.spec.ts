import { DomainException } from '../exceptions/domain.exception';
import { Money } from './money.vo';

describe('Money', () => {
  it('normalises amounts to two decimals and upper-cases the currency', () => {
    const money = Money.create(19.999, 'usd');

    expect(money.getAmount()).toBe(20);
    expect(money.getCurrency()).toBe('USD');
  });

  it('does not leak floating point errors into sums', () => {
    const sum = Money.create(0.1).add(Money.create(0.2));

    expect(sum.getAmount()).toBe(0.3);
    expect(sum.toCents()).toBe(30);
  });

  it('multiplies by a quantity', () => {
    expect(Money.create(149.99).multipy(3).toCents()).toBe(44997);
  });

  it('rejects negative amounts and negative results', () => {
    expect(() => Money.create(-1)).toThrow(DomainException);
    expect(() => Money.create(1).subtract(Money.create(2))).toThrow(
      DomainException,
    );
  });

  it('refuses to combine different currencies', () => {
    expect(() => Money.create(1, 'USD').add(Money.create(1, 'EUR'))).toThrow(
      DomainException,
    );
  });
});
