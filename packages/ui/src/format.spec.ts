import { label } from './format';

describe('label', () => {
  it('turns codes and field names into words', () => { expect(label('OUT_FOR_DELIVERY')).toBe('Out for delivery'); expect(label('postalCode')).toBe('Postal code'); expect(label('KYC')).toBe('KYC'); });
  it('copes with names that start with an underscore, as helper fields in forms do', () => expect(label('_label')).toBe('Label'));
  it('shows a dash for nothing', () => { expect(label(null)).toBe('–'); expect(label('')).toBe('–'); });
});
