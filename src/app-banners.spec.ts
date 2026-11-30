import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './app.module.js';
import { PrismaService } from './database/prisma.service.js';
import { AuthTokenService } from './modules/auth/auth-token.service.js';
import { OrderExpirationWorker } from './modules/orders/order-expiration.worker.js';
import { AsaasReconciliationWorker } from './modules/payments/asaas-reconciliation.worker.js';
import { ShippingLabelSyncWorker } from './modules/shipments/shipping-label-sync.worker.js';

describe('Banner routes in the complete application', () => {
  let app: INestApplication;
  const id = 'a99d3fe9-a5fb-4f35-9218-88592106d61f';
  const db = {
    banner: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(AuthTokenService)
      .useValue({
        verifyClaims: vi.fn().mockResolvedValue({ userId: id, authVersion: 0 }),
      })
      .overrideProvider(OrderExpirationWorker)
      .useValue({})
      .overrideProvider(AsaasReconciliationWorker)
      .useValue({})
      .overrideProvider(ShippingLabelSyncWorker)
      .useValue({})
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    db.banner.findMany.mockResolvedValue([]);
    db.user.findUnique.mockResolvedValue({
      id,
      name: 'Test admin',
      email: 'admin@example.invalid',
      role: 'ADMIN',
      authVersion: 0,
    });
  });
  afterAll(async () => {
    await app?.close();
  });

  it('serves an empty public banner list instead of a missing route', async () => {
    await request(app.getHttpServer())
      .get('/banners')
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect({ data: [] });
    expect(db.banner.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { active: true },
      }),
    );
  });
  it('requires authentication for the administrative banner list', async () => {
    await request(app.getHttpServer()).get('/admin/banners').expect(401);
    expect(db.banner.findMany).not.toHaveBeenCalled();
  });
  it('denies the administrative list to a customer', async () => {
    db.user.findUnique.mockResolvedValueOnce({
      id,
      name: 'Test customer',
      email: 'customer@example.invalid',
      role: 'CUSTOMER',
      authVersion: 0,
    });
    await request(app.getHttpServer())
      .get('/admin/banners')
      .set('Authorization', 'Bearer test-token')
      .expect(403);
    expect(db.banner.findMany).not.toHaveBeenCalled();
  });
  it('serves all banner metadata to an authenticated administrator', async () => {
    const date = new Date('2026-11-30T12:00:00Z');
    db.banner.findMany.mockResolvedValueOnce([
      {
        id,
        title: 'Test banner',
        link: '/#catalogo',
        active: false,
        sortOrder: 0,
        createdAt: date,
        updatedAt: date,
      },
    ]);
    const response = await request(app.getHttpServer())
      .get('/admin/banners')
      .set('Authorization', 'Bearer test-token')
      .expect(200);
    expect(response.body.data[0]).toMatchObject({
      id,
      active: false,
      imageUrl: `/banners/${id}/image?v=${date.getTime()}`,
    });
    expect(db.banner.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
    expect(response.body.data[0]).not.toHaveProperty('image');
  });
});
