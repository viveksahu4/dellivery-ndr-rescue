/**
 * Standalone local mock TMS for demos without a hosted key.
 *
 *   Terminal 1: npm run mock:tms
 *   Terminal 2: $env:TMS_BASE_URL="http://127.0.0.1:4010"; $env:TMS_API_KEY="local-mock-key"; npm run dev
 *
 * Seeds a handful of open NDRs across reasons/languages so the ops console and
 * customer chat are usable immediately. This is a demo helper only; production
 * uses the hosted TMS via TMS_BASE_URL / TMS_API_KEY.
 */
import { createMockTms, mockIsoDate, type MockTmsSeed } from '../src/lib/tms/mockServer';

const port = Number(process.env.MOCK_TMS_PORT || 4010);
const apiKey = process.env.MOCK_TMS_KEY || 'local-mock-key';

const seeds: MockTmsSeed[] = [
  {
    awb: 'DLV-DEMO-1001',
    reason_code: 'ADDRESS_ISSUE',
    brand: 'Bewakoof',
    language: 'en',
    customer_name: 'Asha Verma',
    phone: '+919876543210',
    city: 'Pune',
    line1: '12 Old Street',
    landmark: 'Old Temple',
    pincode: '411021',
    cod_amount: 1499,
    item_name: 'Classic Oversized T-Shirt',
  },
  {
    awb: 'DLV-DEMO-1002',
    reason_code: 'CUSTOMER_NOT_REACHABLE',
    brand: 'boAt',
    language: 'hinglish',
    customer_name: 'Rahul Mehta',
    phone: '+919812345678',
    city: 'Mumbai',
    line1: 'B-402, Sea Breeze Apartments',
    landmark: 'Citi Mall',
    pincode: '400021',
    cod_amount: 2499,
    item_name: 'Airdopes 141',
  },
  {
    awb: 'DLV-DEMO-1003',
    reason_code: 'COD_NOT_READY',
    brand: 'Mamaearth',
    language: 'hi',
    customer_name: 'Priya Nair',
    phone: '+919800011122',
    city: 'Bengaluru',
    line1: 'Flat 7C, Green Residency',
    landmark: 'Metro Station',
    pincode: '560038',
    cod_amount: 899,
    item_name: 'Vitamin C Face Serum',
  },
  {
    awb: 'DLV-DEMO-1004',
    reason_code: 'CUSTOMER_REFUSED',
    brand: 'Wakefit',
    language: 'ta',
    customer_name: 'Kavin Raj',
    phone: '+919800011133',
    city: 'Coimbatore',
    line1: 'No. 22, Kamaraj Street',
    landmark: 'Periya Kovil',
    pincode: '641012',
    cod_amount: 5999,
    item_name: 'Orthopedic Memory Foam Pillow',
  },
  {
    awb: 'DLV-DEMO-1005',
    reason_code: 'FUTURE_DELIVERY_REQUESTED',
    brand: 'The Souled Store',
    language: 'en',
    customer_name: 'Sneha Kulkarni',
    phone: '+919800011144',
    city: 'Pune',
    line1: 'House 5, Rose Villa',
    landmark: 'Bus Stand',
    pincode: '411048',
    cod_amount: 1299,
    item_name: 'Marvel Graphic Tee',
  },
];

async function main() {
  const mock = await createMockTms({ apiKey, port, latencyMs: 25 });
  for (const seed of seeds) mock.seedNdr(seed);

  console.log(`\nMock TMS listening on ${mock.url}`);
  console.log(`API key: ${apiKey}`);
  console.log(`Seeded open NDRs: ${mock.state.ndrs.size}`);
  for (const n of mock.state.ndrs.values()) {
    console.log(`  - ${n.awb}  ${n.reason_code.padEnd(26)} ${n.brand}`);
  }
  console.log(`\nStart the app against this mock:`);
  console.log(`  PowerShell:  $env:TMS_BASE_URL="${mock.url}"; $env:TMS_API_KEY="${apiKey}"; npm run dev`);
  console.log(`  bash/zsh:    TMS_BASE_URL=${mock.url} TMS_API_KEY=${apiKey} npm run dev`);
  console.log(`\nSuggested valid reattempt dates: ${mockIsoDate(1)}, ${mockIsoDate(2)}, ${mockIsoDate(3)} (IST, no Sundays).`);
  console.log('Press Ctrl+C to stop.\n');

  const shutdown = async () => {
    await mock.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
