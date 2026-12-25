import { Controller, Get, Injectable, Logger, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Permission } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { userId } from '../core/auth.guard';
import { crudController } from '../core/crud';
import { asSystem } from '../core/context';
import { Channel, Db, Tx } from '../core/db';
import { env } from '../core/env';
import { Filter, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { PgBus } from '../core/realtime';

/** Built-in wording. Operations can override any text per channel in notification_templates. */
export const TEMPLATES: Record<string, { subject: string; body: string; channels: Channel[] }> = {
  'auth.otp': { subject: 'Your AquaFlow code', body: '{{code}} is your AquaFlow code. It expires in 10 minutes. Do not share it.', channels: ['SMS', 'EMAIL'] },
  'member.invited': { subject: 'You have been added to {{business}}', body: '{{business}} added you on AquaFlow as {{role}}. Use "Forgot password" with this phone or email to set your password.', channels: ['SMS', 'EMAIL'] },
  'vendor.submitted': { subject: 'New registration: {{business}}', body: '{{business}} submitted a registration for review.', channels: ['IN_APP'] },
  'vendor.decided': { subject: 'Your registration: {{decision}}', body: '{{business}}: {{decision}}. {{remarks}}', channels: ['IN_APP', 'EMAIL', 'SMS'] },
  'compliance.decided': { subject: '{{name}}: {{decision}}', body: 'Your document for {{name}} was {{decision}}. {{remarks}}', channels: ['IN_APP', 'EMAIL'] },
  'compliance.expiring': { subject: '{{name}} expires on {{date}}', body: 'Upload the renewed document for {{name}} before {{date}} to keep selling without interruption.', channels: ['IN_APP', 'EMAIL', 'SMS'] },
  'product.moderated': { subject: '{{product}}: {{decision}}', body: '{{product}} is now {{decision}}. {{remarks}}', channels: ['IN_APP'] },
  'order.confirmed': { subject: 'Order {{number}} confirmed', body: 'We have your order {{number}} for {{total}}.', channels: ['IN_APP', 'SMS', 'WHATSAPP'] },
  'order.new': { subject: 'New order {{number}}', body: 'Accept order {{number}} worth {{total}} to start preparing it.', channels: ['IN_APP', 'SMS'] },
  'order.status': { subject: 'Order {{number}}: {{status}}', body: 'Your order {{number}} is now {{status}}. {{remarks}}', channels: ['IN_APP', 'SMS'] },
  'order.review': { subject: 'How was {{product}}?', body: 'Order {{number}} has arrived. A short review helps other customers choose.', channels: ['IN_APP'] },
  'order.expired': { subject: 'Order {{number}} was not paid', body: 'Order {{number}} was cancelled because the payment was not completed in time.', channels: ['IN_APP'] },
  'delivery.assigned': { subject: 'New delivery {{number}}', body: 'Delivery {{number}} is assigned to you for {{date}}.', channels: ['IN_APP', 'SMS'] },
  'delivery.started': { subject: 'Your order is on the way', body: 'Order {{number}} is out for delivery. Give the code shown in your order to the delivery partner only after you receive the goods.', channels: ['IN_APP', 'SMS', 'WHATSAPP'] },
  'refund.completed': { subject: 'Refund of {{amount}} completed', body: 'Refund {{number}} of {{amount}} was completed.', channels: ['IN_APP', 'EMAIL'] },
  'service.booked': { subject: 'New service booking {{number}}', body: '{{service}} requested for {{date}}, {{slot}}.', channels: ['IN_APP', 'SMS'] },
  'service.status': { subject: 'Service {{number}}: {{status}}', body: 'Your service booking {{number}}: {{status}}. {{remarks}}', channels: ['IN_APP', 'SMS'] },
  'service.assigned': { subject: 'New job {{number}}', body: '{{service}} on {{date}}, {{slot}}.', channels: ['IN_APP', 'SMS'] },
  'service.quoted': { subject: 'Quotation {{number}} needs your approval', body: 'Your technician quoted {{total}}. Review and approve it to continue.', channels: ['IN_APP', 'SMS', 'WHATSAPP'] },
  'amc.reminder': { subject: 'Maintenance visit due on {{date}}', body: 'A visit under contract {{number}} is due on {{date}}.', channels: ['IN_APP', 'SMS', 'WHATSAPP'] },
  'amc.expiring': { subject: 'Your maintenance contract ends on {{date}}', body: 'Renew contract {{number}} before {{date}} to stay covered.', channels: ['IN_APP', 'EMAIL', 'SMS'] },
  'subscription.failed': { subject: 'We could not schedule your delivery', body: 'Delivery for {{date}} under {{number}} was not created: {{reason}}', channels: ['IN_APP', 'SMS'] },
  'subscription.changed': { subject: 'Subscription {{number}}: {{status}}', body: 'Your subscription {{number}} is now {{status}}.', channels: ['IN_APP'] },
  'distribution.status': { subject: 'Bulk order {{number}}: {{status}}', body: 'Bulk order {{number}} is now {{status}}. {{remarks}}', channels: ['IN_APP', 'EMAIL'] },
  'payout.status': { subject: 'Payout {{number}}: {{status}}', body: 'Payout {{number}} of {{amount}}: {{status}}. {{remarks}}', channels: ['IN_APP', 'EMAIL', 'SMS'] },
  'stock.low': { subject: 'Low stock: {{product}}', body: '{{product}} at {{warehouse}} is down to {{quantity}}.', channels: ['IN_APP'] },
  'support.reply': { subject: 'Ticket {{number}} updated', body: '{{remarks}}', channels: ['IN_APP', 'EMAIL'] },
  'invoice.overdue': { subject: 'Invoice {{number}} is overdue', body: 'Invoice {{number}} has {{amount}} outstanding since {{date}}.', channels: ['IN_APP', 'EMAIL'] },
};
const render = (t: string, vars: Record<string, unknown>) => t.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? '')).replace(/\s+/g, ' ').trim();

/** Provider port for outbound messages. Without a configured relay the message is recorded as SIMULATED, never as sent. */
@Injectable()
export class MessagingProvider {
  private readonly log = new Logger('Messaging');
  /** Last simulated messages, for local development and tests only. */
  readonly simulated: { channel: Channel; to: string; subject: string; body: string }[] = [];
  async send(channel: Channel, to: string, subject: string, body: string): Promise<{ state: 'SENT' | 'SIMULATED'; provider: string }> {
    const url = { EMAIL: env().EMAIL_WEBHOOK_URL, SMS: env().SMS_WEBHOOK_URL, WHATSAPP: env().WHATSAPP_WEBHOOK_URL, IN_APP: undefined }[channel];
    if (!url) {
      if (env().NODE_ENV !== 'production') { this.simulated.push({ channel, to, subject, body }); if (this.simulated.length > 200) this.simulated.shift(); }
      this.log.warn(`${channel} not configured: message "${subject}" simulated`);
      return { state: 'SIMULATED', provider: 'development' };
    }
    const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(10_000), headers: { 'Content-Type': 'application/json', ...(env().MESSAGING_WEBHOOK_TOKEN && { Authorization: `Bearer ${env().MESSAGING_WEBHOOK_TOKEN}` }) }, body: JSON.stringify({ channel, to, subject, body }) });
    if (!res.ok) throw new Error(`${channel} relay answered ${res.status}`);
    return { state: 'SENT', provider: new URL(url).host };
  }
}

@Injectable()
export class NotificationService {
  constructor(private readonly db: Db, private readonly jobs: JobService, private readonly messaging: MessagingProvider) {
    this.jobs.register('notification.deliver', (p) => this.deliver(p.notificationId, p.channel));
  }
  async notify(tx: Tx, userIds: (string | null | undefined)[], code: string, vars: Record<string, unknown> = {}, o: { link?: string; tenantId?: string } = {}): Promise<void> {
    const recipients = [...new Set(userIds.filter((u): u is string => !!u))];
    if (!recipients.length) return;
    const base = TEMPLATES[code];
    if (!base) throw new Error(`Unknown notification ${code}`);
    const custom = await tx.notificationTemplate.findUnique({ where: { code_channel: { code, channel: 'IN_APP' } } });
    const text = custom?.active ? custom : base;
    for (const uid of recipients) {
      const n = await tx.notification.create({ data: { userId: uid, tenantId: o.tenantId, type: code, title: render(text.subject, vars), body: render(text.body, vars), link: o.link } });
      await PgBus.publish(tx, `user:${uid}`, 'notification', { id: n.id, type: code, title: n.title, body: n.body, link: o.link });
      for (const channel of base.channels) if (channel !== 'IN_APP') await this.jobs.enqueue(tx, 'notification.deliver', { notificationId: n.id, channel }, { key: `notify:${n.id}:${channel}` });
    }
  }
  /** Everyone in a business who holds a permission, e.g. all users who can fulfil orders. */
  async notifyTenant(tx: Tx, tenantId: string, permission: Permission, code: string, vars: Record<string, unknown> = {}, link?: string): Promise<void> {
    const rows = await asSystem(async () => tx.membership.findMany({ where: { tenantId, status: 'ACTIVE', user: { status: 'ACTIVE', userRoles: { some: { tenantId, role: { rolePermissions: { some: { permission: { code: permission } } } } } } } }, select: { userId: true } }));
    await this.notify(tx, rows.map((r) => r.userId), code, vars, { tenantId, link });
    await PgBus.publish(tx, `tenant:${tenantId}`, code, { link });
  }
  async notifyPlatform(tx: Tx, permission: Permission, code: string, vars: Record<string, unknown> = {}, link?: string): Promise<void> {
    const rows = await asSystem(async () => tx.user.findMany({ where: { status: 'ACTIVE', userRoles: { some: { tenantId: null, role: { scope: 'PLATFORM', rolePermissions: { some: { permission: { code: permission } } } } } } }, select: { id: true } }));
    await this.notify(tx, rows.map((r) => r.id), code, vars, { link });
  }
  private async deliver(notificationId: string, channel: Channel): Promise<void> {
    const n = await this.db.notification.findUnique({ where: { id: notificationId }, include: { user: true } });
    if (!n || (await this.db.notificationDelivery.findFirst({ where: { notificationId, channel, state: { not: 'FAILED' } } }))) return;
    const to = channel === 'EMAIL' ? n.user.email : n.user.phone;
    const optedOut = (n.user.preferences as any)?.[`mute_${channel.toLowerCase()}`] === true;
    if (!to || optedOut) { await this.db.notificationDelivery.create({ data: { notificationId, channel, state: 'SKIPPED', provider: 'none', error: optedOut ? 'Muted by the user' : 'No destination on file' } }); return; }
    try {
      const r = await this.messaging.send(channel, to, n.title, n.body);
      await this.db.notificationDelivery.create({ data: { notificationId, channel, destination: to, state: r.state, provider: r.provider } });
    } catch (e: any) { await this.db.notificationDelivery.create({ data: { notificationId, channel, destination: to, state: 'FAILED', provider: 'relay', error: String(e.message).slice(0, 500) } }); throw e; }
  }
}

@ApiTags('Notifications') @Controller('notifications')
export class NotificationsController {
  constructor(private readonly db: Db) {}
  @Get() @Route({ summary: 'List my notifications', paged: true, returns: 'Notification' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.notification, q, { where: { userId: userId() }, filters: ['type'] }); }
  @Get('unread-count') @Route({ summary: 'Count my unread notifications' })
  async unread() { return { count: await this.db.notification.count({ where: { userId: userId(), readAt: null } }) }; }
  @Post('read-all') @Route({ summary: 'Mark all my notifications as read', status: 200 })
  async readAll() { const r = await this.db.notification.updateMany({ where: { userId: userId(), readAt: null }, data: { readAt: new Date() } }); return { updated: r.count }; }
  @Post(':id/read') @Route({ summary: 'Mark a notification as read', status: 200 })
  async read(@Param('id', ParseUUIDPipe) id: string) { const r = await this.db.notification.updateMany({ where: { id, userId: userId() }, data: { readAt: new Date() } }); return { updated: r.count }; }
}
export const NotificationTemplatesController = crudController({
  path: 'notification-templates', tag: 'Notifications', model: 'NotificationTemplate', label: 'notification template', read: ['notifications.manage'], write: ['notifications.manage'], schema: v.notificationTemplate, tenant: false,
  list: { search: ['code', 'subject'], filters: ['channel', 'active'], sort: ['code'] },
});
