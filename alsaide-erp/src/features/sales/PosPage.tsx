import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field, Input, Money, PageHeader, Select } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { findForSale, loadCatalog, searchCatalog, type Product } from '@/features/products/api';
import { partyOptions } from '@/features/parties/api';
import { toMessage } from '@/lib/errors';
import { fmtDateTime, fmtMoney, methodLabel, PAYMENT_METHODS, type PaymentMethod } from '@/lib/format';
import { useDebounced, useIdempotencyKey } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { useOnline } from '@/lib/offline/network';
import { isQueued } from '@/lib/offline/outbox';
import { printReceipt } from '@/lib/print';
import { useSettings } from '@/features/settings/api';
import { createSale, type CartLine } from './api';
import { addToCart, setQty, subtotal } from './cart';
import { Receipt } from './Receipt';

interface LocalReceipt { at: string; lines: CartLine[]; subtotal: number; discount: number; total: number; paid: number; method: PaymentMethod }

/** Provisional receipt for a sale recorded offline (its number is assigned when it syncs). */
function OfflineReceipt({ r }: { r: LocalReceipt }) {
  const settings = useSettings();
  return (
    <div className="receipt">
      <h2>{settings.data?.company_name ?? 'المكتبة'}</h2>
      <p>إيصال مؤقت (بانتظار المزامنة)<br />{fmtDateTime(r.at)}</p>
      <table><tbody>{r.lines.map((l) => (
        <tr key={l.product_id}><td>{l.name}</td><td>{l.qty}×{fmtMoney(l.unit_price)}</td><td>{fmtMoney(l.qty * l.unit_price)}</td></tr>
      ))}</tbody></table>
      <p>المجموع: {fmtMoney(r.subtotal)}<br />الخصم: {fmtMoney(r.discount)}<br />
        <strong>الصافي: {fmtMoney(r.total)} {settings.data?.currency_code}</strong><br />
        المدفوع ({methodLabel(r.method)}): {fmtMoney(r.paid)}</p>
      <p>شكرًا لزيارتكم</p>
    </div>
  );
}

export function PosPage() {
  const toast = useToast();
  const scanRef = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState('');
  const [discount, setDiscount] = useState(0);
  const [paidInput, setPaidInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [lastSale, setLastSale] = useState<string | null>(null);
  const [offlineReceipt, setOfflineReceipt] = useState<LocalReceipt | null>(null);
  const qc = useQueryClient();
  const online = useOnline();
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: loadCatalog, staleTime: 60_000 });
  const [idem, renewIdem] = useIdempotencyKey();

  const search = useDebounced(term, 250);
  const remote = useQuery({ queryKey: ['pos-search', search], queryFn: () => findForSale(search), enabled: online && search.length >= 2 });
  const results = { data: online ? remote.data : searchCatalog(catalog.data ?? [], search) };
  const customers = useQuery({ queryKey: ['customers', 'options'], queryFn: () => partyOptions('customers') });

  const sub = subtotal(cart);
  const total = Math.max(0, sub - discount);
  const paid = paidInput === '' ? null : Number(paidInput);

  const sale = useAction(createSale, {
    success: 'تم حفظ الفاتورة',
    invalidate: ['sales', 'products', 'catalog', 'dashboard', 'customers', 'reports'],
    onSuccess: (id) => {
      if (isQueued(id)) {
        // Offline: keep the local catalog honest until the sale syncs.
        const sold = new Map(cart.map((l) => [l.product_id, l.qty]));
        qc.setQueryData<Product[]>(['catalog'], (old) => old?.map((p) => (sold.has(p.id) ? { ...p, qty_on_hand: Number(p.qty_on_hand) - (sold.get(p.id) ?? 0) } : p)));
        setOfflineReceipt({ at: new Date().toISOString(), lines: cart, subtotal: sub, discount, total, paid: paid ?? total, method });
        setLastSale(null);
      } else {
        setOfflineReceipt(null);
        setLastSale(id);
      }
      setCart([]); setDiscount(0); setPaidInput(''); setNote(''); setCustomer('');
      renewIdem();
      scanRef.current?.focus();
    },
  });

  async function onScan(e: FormEvent) {
    e.preventDefault();
    try {
      const found = online ? await findForSale(term) : searchCatalog(catalog.data ?? [], term);
      const exact = found.find((p) => p.barcode === term.trim() || p.sku === term.trim()) ?? (found.length === 1 ? found[0] : undefined);
      if (!exact) return;
      if (exact.qty_on_hand <= 0) toast('الصنف غير متوفر في المخزون', 'bad');
      setCart((c) => addToCart(c, exact));
      setTerm('');
    } catch (err) {
      toast(toMessage(err), 'bad');
    }
  }

  function checkout() {
    if (!cart.length) return;
    sale.run({ customer: customer || null, lines: cart, discount, paid, method, note, idem });
  }

  return (
    <>
      <PageHeader title="نقطة البيع" />
      <div className="pos">
        <Card>
          <form onSubmit={onScan}>
            <Input ref={scanRef} autoFocus placeholder="امسح الباركود أو اكتب اسم الكتاب" value={term} onChange={(e) => setTerm(e.target.value)} maxLength={60} />
          </form>
          {search.length >= 2 && (
            <ul className="results">
              {(results.data ?? []).map((p) => (
                <li key={p.id}>
                  <button type="button" disabled={p.qty_on_hand <= 0} onClick={() => { setCart((c) => addToCart(c, p)); setTerm(''); }}>
                    <span>{p.name}</span>
                    <span className="muted small">المتاح {p.qty_on_hand} · <Money value={p.sale_price} /></span>
                  </button>
                </li>
              ))}
              {results.data?.length === 0 && <li className="muted pad">لا نتائج</li>}
            </ul>
          )}
          <table className="table cart">
            <thead><tr><th>الصنف</th><th className="num">الكمية</th><th className="num">السعر</th><th className="num">الإجمالي</th></tr></thead>
            <tbody>
              {cart.map((l) => (
                <tr key={l.product_id}>
                  <td>{l.name}</td>
                  <td className="num">
                    <Input type="number" className="qty" min={0} max={l.available} value={l.qty}
                      onChange={(e) => setCart((c) => setQty(c, l.product_id, Number(e.target.value)))} />
                  </td>
                  <td className="num"><Money value={l.unit_price} /></td>
                  <td className="num"><Money value={l.qty * l.unit_price} /></td>
                </tr>
              ))}
              {!cart.length && <tr><td colSpan={4} className="muted center pad">السلة فارغة</td></tr>}
            </tbody>
          </table>
        </Card>

        <Card className="checkout">
          <Field label="العميل (اختياري، مطلوب للبيع الآجل)">
            <Select value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="عميل نقدي" options={customers.data ?? []} />
          </Field>
          <Field label="الخصم"><Input type="number" min={0} max={sub} step="0.01" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} /></Field>
          <Field label="طريقة الدفع"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
          <Field label="المدفوع" hint="اتركه فارغًا إذا دُفع كامل المبلغ">
            <Input type="number" min={0} max={total} step="0.01" value={paidInput} onChange={(e) => setPaidInput(e.target.value)} />
          </Field>
          <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
          <dl className="totals">
            <dt>المجموع</dt><dd><Money value={sub} /></dd>
            <dt>الخصم</dt><dd><Money value={discount} /></dd>
            <dt className="strong">الصافي</dt><dd><Money value={total} strong /></dd>
            {paid !== null && <><dt>المتبقي (آجل)</dt><dd><Money value={total - paid} /></dd></>}
          </dl>
          <Button className="w-full big" onClick={checkout} busy={sale.busy} disabled={!cart.length}>إتمام البيع</Button>
          {(lastSale || offlineReceipt) && <Button variant="ghost" className="w-full" onClick={printReceipt}>طباعة آخر إيصال</Button>}
        </Card>
      </div>
      {lastSale && <Receipt saleId={lastSale} />}
      {offlineReceipt && <OfflineReceipt r={offlineReceipt} />}
    </>
  );
}
