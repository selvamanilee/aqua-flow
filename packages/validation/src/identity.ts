import { z } from 'zod';
import { BUSINESS_TYPES, KYC_DOCUMENT_TYPES } from '@aquaflow/types';
import { address, contactAddress, count, email, isoDay, money, optionalText, phone, postalCode, rate, text, uuid } from './common';

export const password = z.string().min(10, 'Use at least 10 characters').max(128).refine((v) => /[a-z]/i.test(v) && /\d/.test(v), 'Include at least one letter and one number');
export const register = z.object({ fullName: text(120), email: email.optional(), phone: phone.optional(), password, asCustomer: z.boolean().default(false) })
  .refine((v) => v.email || v.phone, { path: ['email'], message: 'Enter an email address or phone number' });
export const login = z.object({ identifier: text(200), password: z.string().min(1, 'Enter your password').max(128) });
export const refresh = z.object({ refreshToken: z.string().max(500).optional() });
export const otpRequest = z.object({ destination: text(200), purpose: z.enum(['VERIFY_PHONE', 'VERIFY_EMAIL']) });
export const otpVerify = otpRequest.extend({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });
export const passwordForgot = z.object({ identifier: text(200) });
export const passwordReset = z.object({ identifier: text(200), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'), password });
export const passwordChange = z.object({ currentPassword: z.string().min(1), password });
export const profileUpdate = z.object({ fullName: text(120).optional(), preferences: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional() });

export const memberInvite = z.object({ fullName: text(120), email: email.optional(), phone: phone.optional(), roleCode: text(50), branchId: uuid.optional(), title: optionalText(100) })
  .refine((v) => v.email || v.phone, { path: ['email'], message: 'Enter an email address or phone number' });
export const memberUpdate = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']).optional(), roleCodes: z.array(text(50)).min(1).optional(), title: optionalText(100), branchId: uuid.nullable().optional() });
export const userStatus = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });
export const platformRoles = z.object({ roleCodes: z.array(text(50)) });
export const rolePermissions = z.object({ permissions: z.array(z.string()).max(200) });

export const organization = z.object({
  legalName: text(200), tradeName: optionalText(200), registrationNo: optionalText(50), stateCode: z.string().regex(/^\d{2}$/, 'Enter the 2-digit GST state code').optional(),
  gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN').optional(),
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Enter a valid 10-character PAN').optional(),
  email: email.optional(), phone: phone.optional(), website: z.url().optional(),
});
export const branch = z.object({ name: text(120), code: text(20).toUpperCase(), phone: phone.optional(), isHeadOffice: z.boolean().default(false), active: z.boolean().default(true), address: address.optional() });
export const warehouse = z.object({ name: text(120), code: text(20).toUpperCase(), branchId: uuid.optional(), isDefault: z.boolean().default(false), active: z.boolean().default(true), address: address.optional() });
export const tenantStatus = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']), reason: optionalText(500) });

export const vendorRegistration = z.object({
  businessName: text(160), businessType: z.enum(BUSINESS_TYPES), isIndividual: z.boolean().default(false),
  organization, address, contactName: text(120), contactPhone: phone, contactEmail: email.optional(), description: optionalText(2000),
}).refine((v) => !v.isIndividual || v.businessType === 'SMALL_SELLER', { path: ['isIndividual'], message: 'Individual registration is available to small sellers only' });
export const vendorProfile = z.object({
  displayName: text(160).optional(), description: optionalText(2000), contactName: optionalText(120), contactEmail: email.optional(), contactPhone: phone.optional(), yearEstablished: z.coerce.number().int().min(1800).max(2100).optional(),
  minOrderAmount: money.optional(), deliveryFee: money.optional(), freeDeliveryAbove: money.nullable().optional(), leadTimeHours: count.max(720).optional(), acceptsCod: z.boolean().optional(),
});
export const vendorDocument = z.object({ docType: z.enum(KYC_DOCUMENT_TYPES), docNumber: optionalText(60), fileId: uuid, expiresAt: isoDay.optional() });
export const bankAccount = z.object({
  accountHolder: text(160), accountNumber: z.string().trim().regex(/^\d{9,18}$/, 'Enter a 9 to 18 digit account number'),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid 11-character IFSC'), bankName: text(120),
});
export const serviceAreas = z.object({ kind: z.enum(['DELIVERY', 'RO_SERVICE']), postalCodes: z.array(postalCode).min(1).max(500) });
export const documentDecision = z.object({ decision: z.enum(['VERIFIED', 'REJECTED']), reason: optionalText(500) }).refine((v) => v.decision === 'VERIFIED' || v.reason, { path: ['reason'], message: 'Explain why the document was rejected' });
export const bankDecision = z.object({ decision: z.enum(['VERIFIED', 'FAILED']), method: text(60).default('MANUAL_REVIEW'), reference: optionalText(120) });
export const vendorDecision = z.object({ decision: z.enum(['APPROVED', 'CHANGES_REQUESTED', 'REJECTED']), remarks: optionalText(1000) }).refine((v) => v.decision === 'APPROVED' || v.remarks, { path: ['remarks'], message: 'Tell the applicant what needs to change' });
export const vendorCommission = z.object({ commissionRate: rate.nullable() });

export const complianceRequirement = z.object({
  code: text(40).toUpperCase(), name: text(160), description: optionalText(2000), businessType: z.enum(BUSINESS_TYPES), country: z.string().length(2).default('IN'), state: text(50).default('*'), mandatory: z.boolean().default(true),
  validityMonths: z.coerce.number().int().min(1).max(240).nullable().optional(), reminderDays: z.array(z.number().int().min(0).max(365)).max(10).default([60, 30, 7]), legalBasis: optionalText(500),
  legalReviewStatus: z.enum(['PENDING_LEGAL_REVIEW', 'CONFIRMED', 'NOT_APPLICABLE']).default('PENDING_LEGAL_REVIEW'), active: z.boolean().default(true),
});
export const complianceSubmission = z.object({ requirementId: uuid, documentNumber: optionalText(80), fileId: uuid, issuedAt: isoDay.optional(), expiresAt: isoDay.optional() });
export const complianceDecision = z.object({ decision: z.enum(['APPROVED', 'REJECTED']), remarks: optionalText(1000) }).refine((v) => v.decision === 'APPROVED' || v.remarks, { path: ['remarks'], message: 'Explain why the document was rejected' });

export const customerProfile = z.object({ name: text(120).optional(), phone: phone.optional(), email: email.optional() });
export const customerAddress = contactAddress.extend({ label: text(40), isDefault: z.boolean().default(false) });
export const corporateAccount = z.object({ name: text(200), gstin: optionalText(15), creditLimit: money.default('0'), paymentTermsDays: count.max(180).default(30), wholesalePricing: z.boolean().default(true), active: z.boolean().default(true) });
export const corporateContract = z.object({ corporateAccountId: uuid, startDate: isoDay, endDate: isoDay, terms: optionalText(5000), status: z.enum(['DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED']).default('DRAFT'), fileId: uuid.optional() });
export const corporateMember = z.object({ customerId: uuid });
