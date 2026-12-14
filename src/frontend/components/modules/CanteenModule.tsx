import React, { useMemo, useState } from 'react';
import { Clock, CreditCard, Minus, Plus, PlusCircle, RotateCcw, Search, ShoppingBag, UtensilsCrossed, Wallet } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { ROLE_LABELS, type CanteenMenuItem, type CanteenOrder, type UserProfile, type WalletTransaction } from '../../../types/visioncampus.ts';

interface CanteenModuleProps {
  currentUser: UserProfile;
  menu: CanteenMenuItem[];
  orders: CanteenOrder[];
  walletBalance: number;
  walletTransactions: WalletTransaction[];
  onRefresh: () => void;
}

const MENU_CATS = ['All', 'Breakfast', 'Meals', 'Snacks', 'Beverages'] as const;
const WALLET_LIMIT = 100;

export const CanteenModule: React.FC<CanteenModuleProps> = ({
  currentUser,
  menu,
  orders,
  walletBalance,
  walletTransactions,
  onRefresh,
}) => {
  const isAdmin = currentUser.role === 'super_admin' || currentUser.role === 'campus_admin';

  const [category, setCategory] = useState<(typeof MENU_CATS)[number]>('All');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Record<number, number>>({});
  const [paymentMethod, setPaymentMethod] = useState<CanteenOrder['payment_method']>('Campus Wallet');
  const [placing, setPlacing] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Admin add dish state
  const [dishName, setDishName] = useState('');
  const [dishCategory, setDishCategory] = useState<CanteenMenuItem['category']>('Snacks');
  const [dishPrice, setDishPrice] = useState(60);
  const [dishPrep, setDishPrep] = useState(8);
  const [dishDesc, setDishDesc] = useState('');
  const [addingDish, setAddingDish] = useState(false);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menu.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
    });
  }, [menu, category, search]);

  const cartLines = useMemo(() => {
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([idStr, qty]) => {
        const dish = menu.find((m) => m.id === Number(idStr));
        return dish ? { dish, qty } : null;
      })
      .filter((x): x is { dish: CanteenMenuItem; qty: number } => Boolean(x));
  }, [cart, menu]);

  const cartSubtotal = cartLines.reduce((sum, line) => sum + line.dish.price * line.qty, 0);
  const availableCount = menu.filter((m) => m.available === 1).length;
  const readyCount = orders.filter((o) => o.status === 'Ready').length;
  const activeOrdersCount = orders.filter((o) => o.status === 'Placed' || o.status === 'Preparing' || o.status === 'Ready').length;

  const availableWalletCredit = Math.max(0, WALLET_LIMIT + walletBalance);
  const walletDueAmount = Math.max(0, -walletBalance);
  const walletUsedPct = Math.min(100, Math.round((walletDueAmount / WALLET_LIMIT) * 100));
  const exceedsWalletLimit = paymentMethod === 'Campus Wallet' && cartSubtotal > availableWalletCredit;

  const updateCart = (id: number, delta: number) => {
    setCart((prev) => {
      const nextQty = Math.max(0, (prev[id] || 0) + delta);
      if (nextQty === 0) {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      }
      return { ...prev, [id]: nextQty };
    });
  };

  const handleWalletRefund = async () => {
    if (walletDueAmount <= 0) return;
    setRefunding(true);
    setMsg(null);
    setErrMsg(null);
    try {
      const res = await apiFetch<{ refunded_amount: number; wallet_balance: number }>('/api/canteen/wallet/refund', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setMsg(`Refunded ₹${res.refunded_amount} to your Campus Smart Wallet card. Current balance restored to ₹${res.wallet_balance}.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to process wallet refund');
    } finally {
      setRefunding(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (cartLines.length === 0) return;
    if (exceedsWalletLimit) {
      setErrMsg(
        `Order total ₹${cartSubtotal} exceeds your remaining ₹${availableWalletCredit} Campus Wallet limit. Refund ₹${walletDueAmount} to your wallet or switch to UPI.`
      );
      return;
    }
    setPlacing(true);
    setMsg(null);
    setErrMsg(null);
    try {
      const res = await apiFetch<{ pickup_token: string; total_amount: number }>('/api/canteen/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: cartLines.map((l) => ({ menu_item_id: l.dish.id, quantity: l.qty })),
          payment_method: paymentMethod,
        }),
      });
      setCart({});
      setMsg(`Order placed! Your pickup token is ${res.pickup_token} (₹${res.total_amount}).`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to place canteen order');
    } finally {
      setPlacing(false);
    }
  };

  const handleOrderStatus = async (orderId: number, status: CanteenOrder['status']) => {
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/canteen/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update order status');
    }
  };

  const handleToggleAvailable = async (item: CanteenMenuItem) => {
    await apiFetch(`/api/canteen/menu/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ available: item.available ? 0 : 1 }),
    });
    onRefresh();
  };

  const handleAddDish = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingDish(true);
    setMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/canteen/menu', {
        method: 'POST',
        body: JSON.stringify({
          name: dishName,
          category: dishCategory,
          price: dishPrice,
          prep_minutes: dishPrep,
          is_veg: 1,
          description: dishDesc,
        }),
      });
      setDishName('');
      setDishDesc('');
      setMsg(`Added "${dishName}" to the campus canteen menu.`);
      onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to add menu item');
    } finally {
      setAddingDish(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Campus Canteen &amp; Express Token Counter
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            100% Pure Vegetarian Campus Kitchen · Order fresh meals and beverages online with digital pickup tokens
          </p>
        </div>
        <span className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-lg self-start sm:self-auto">
          <span className="w-3.5 h-3.5 border border-emerald-700 rounded-[2px] flex items-center justify-center">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-700" />
          </span>
          <span>100% Pure Veg College</span>
        </span>
      </div>

      {/* KPI Strip */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-blue-200">
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Menu Dishes</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {availableCount} <span className="text-sm font-normal text-slate-500">/ {menu.length}</span>
          </div>
          <div className="text-xs text-slate-600 mt-0.5">Available right now</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Active Orders</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{activeOrdersCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">Placed, preparing, or ready</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Ready for Pickup</div>
          <div className="font-display text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">{readyCount}</div>
          <div className="text-xs text-slate-600 mt-0.5">Collect at Express Counter</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A]">Current Cart</div>
          <div className="font-mono text-2xl font-bold text-[#1E3A8A] mt-1.5 tabular-nums">₹{cartSubtotal}</div>
          <div className="text-xs text-slate-600 mt-0.5">
            {cartLines.reduce((s, l) => s + l.qty, 0)} item(s) selected
          </div>
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium rounded-lg">
          {msg}
        </div>
      )}
      {errMsg && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-lg">
          {errMsg}
        </div>
      )}

      {/* Campus Smart Wallet Card (starts at ₹0, up to ₹100 food purchase credit, then refund) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 bg-[#0B1220] text-white rounded-xl p-5 border border-slate-800 shadow-[0_2px_10px_rgba(11,18,32,0.16)] flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-[#1E3A8A] border border-blue-400/30 flex items-center justify-center shrink-0">
                <CreditCard className="w-4 h-4 text-white" />
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-300">
                  Campus Smart Wallet Card
                </div>
                <div className="text-xs font-semibold text-white mt-0.5">{currentUser.name}</div>
                <div className="text-[11px] text-slate-400 font-mono">
                  {currentUser.roll_or_emp_id} · {ROLE_LABELS[currentUser.role]}
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-[10px] font-semibold text-blue-200">
              ₹100 Food Limit
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2 border-t border-white/10">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Card Amount</div>
              <div
                className={`font-mono text-xl font-bold tabular-nums mt-0.5 ${
                  walletBalance < 0 ? 'text-amber-300' : 'text-white'
                }`}
              >
                {walletBalance < 0 ? `-₹${Math.abs(walletBalance)}` : `₹${walletBalance}`}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Can Spend</div>
              <div className="font-mono text-xl font-bold tabular-nums text-emerald-300 mt-0.5">
                ₹{availableWalletCredit}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">To Refund</div>
              <div className="font-mono text-xl font-bold tabular-nums text-rose-300 mt-0.5">
                ₹{walletDueAmount}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-300">
              <span>Used ₹{walletDueAmount} of ₹{WALLET_LIMIT} allowance</span>
              <span className="font-mono tabular-nums">{walletUsedPct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  walletUsedPct >= 100 ? 'bg-rose-400' : walletUsedPct >= 60 ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${walletUsedPct}%` }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-300">
              {walletDueAmount === 0
                ? 'Wallet starts at ₹0. Buy food up to ₹100, then refund.'
                : availableWalletCredit === 0
                ? '₹100 wallet limit reached. Refund ₹100 to buy again.'
                : `₹${availableWalletCredit} left on wallet before refund required.`}
            </span>
            <button
              type="button"
              disabled={walletDueAmount <= 0 || refunding}
              onClick={() => void handleWalletRefund()}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                walletDueAmount > 0
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer'
                  : 'bg-white/10 text-slate-400 cursor-not-allowed'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{refunding ? 'Refunding...' : walletDueAmount > 0 ? `Refund ₹${walletDueAmount} to Card` : 'Card Settled (₹0)'}</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between pb-3 mb-3 border-b border-blue-200">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Wallet Card Activity</h2>
            </div>
            <span className="text-[11px] text-slate-600 font-medium">
              Initial ₹0 · Credit Limit ₹100 · Instant Refund
            </span>
          </div>

          {walletTransactions.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-6 bg-white border border-blue-200 rounded-lg text-xs text-slate-500 text-center">
              Your Campus Smart Wallet card starts at ₹0. Place a canteen order using Campus Wallet (up to ₹100) and refund anytime.
            </div>
          ) : (
            <div className="bg-white border border-blue-200 rounded-lg divide-y divide-blue-100 overflow-hidden">
              {walletTransactions.slice(0, 4).map((tx) => {
                const isCredit = tx.tx_type !== 'debit';
                return (
                  <div key={tx.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{tx.description}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {tx.reference} · Balance after: {tx.balance_after < 0 ? `-₹${Math.abs(tx.balance_after)}` : `₹${tx.balance_after}`}
                      </div>
                    </div>
                    <span
                      className={`font-mono font-bold tabular-nums shrink-0 ${
                        isCredit ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {isCredit ? `+₹${tx.amount}` : `-₹${tx.amount}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Menu Grid */}
        <div className="lg:col-span-8 bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-4 mb-4 border-b border-blue-200">
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-[#1E3A8A]" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Today&apos;s Menu</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search dishes..."
                  className="pl-8 pr-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs text-slate-900 w-44 focus:outline-none focus:border-[#1E3A8A]"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {MENU_CATS.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                      category === cat
                        ? 'bg-[#1E3A8A] text-white'
                        : 'bg-white border border-blue-200 text-slate-700 hover:border-[#1E3A8A]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredMenu.length === 0 ? (
              <div className="md:col-span-2 p-8 bg-white border border-blue-200 rounded-lg text-center text-xs text-slate-500">
                No canteen items match the selected filter.
              </div>
            ) : (
              filteredMenu.map((item) => {
                const qty = cart[item.id] || 0;
                return (
                  <div
                    key={item.id}
                    className={`p-4 bg-white border rounded-lg flex flex-col justify-between gap-3 ${
                      item.available ? 'border-blue-200' : 'border-slate-200 opacity-70'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-3.5 h-3.5 border rounded-[2px] flex items-center justify-center shrink-0 ${
                              item.is_veg ? 'border-emerald-700' : 'border-red-700'
                            }`}
                            title={item.is_veg ? 'Vegetarian' : 'Non-Vegetarian'}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${item.is_veg ? 'bg-emerald-700' : 'bg-red-700'}`} />
                          </span>
                          <h3 className="text-xs font-semibold text-slate-900 truncate">{item.name}</h3>
                        </div>
                        <span className="font-mono text-xs font-bold text-[#1E3A8A] tabular-nums shrink-0">
                          ₹{item.price}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">{item.description}</p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-blue-100">
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span>{item.category}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="w-3 h-3" />
                          {item.prep_minutes}m
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => void handleToggleAvailable(item)}
                            className="px-2 py-1 border border-blue-200 hover:border-[#1E3A8A] text-[10px] font-semibold text-slate-700 rounded cursor-pointer"
                          >
                            {item.available ? 'Mark Out' : 'Restock'}
                          </button>
                        )}
                        {!item.available ? (
                          <span className="text-[11px] font-semibold text-red-700">Sold Out</span>
                        ) : qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => updateCart(item.id, 1)}
                            className="px-3 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white text-[11px] font-semibold rounded-md cursor-pointer"
                          >
                            + Add
                          </button>
                        ) : (
                          <div className="flex items-center border border-[#1E3A8A] rounded-md overflow-hidden">
                            <button
                              type="button"
                              onClick={() => updateCart(item.id, -1)}
                              className="px-2 py-1 text-[#1E3A8A] hover:bg-blue-50 cursor-pointer"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="px-2.5 py-1 text-xs font-mono font-bold text-slate-900 tabular-nums bg-blue-50">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCart(item.id, 1)}
                              className="px-2 py-1 text-[#1E3A8A] hover:bg-blue-50 cursor-pointer"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Order Cart + Admin Add Dish */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-blue-200">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Your Order Cart</h2>
              </div>
              {cartLines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart({})}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {cartLines.length === 0 ? (
              <div className="p-6 bg-white border border-blue-200 rounded-lg text-center text-xs text-slate-500">
                Select dishes from the menu to start a counter pickup order.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-white border border-blue-200 rounded-lg divide-y divide-blue-100">
                  {cartLines.map(({ dish, qty }) => (
                    <div key={dish.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{dish.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          ₹{dish.price} × {qty}
                        </div>
                      </div>
                      <div className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                        ₹{dish.price * qty}
                      </div>
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Payment Mode</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as CanteenOrder['payment_method'])}
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  >
                    <option value="Campus Wallet">Campus Smart Wallet (₹{availableWalletCredit} left)</option>
                    <option value="UPI">UPI Instant Pay</option>
                  </select>
                </div>

                {paymentMethod === 'Campus Wallet' && (
                  <div
                    className={`p-2.5 rounded-lg border text-[11px] ${
                      exceedsWalletLimit
                        ? 'bg-red-50 border-red-200 text-red-800'
                        : 'bg-blue-50/70 border-blue-200 text-slate-700'
                    }`}
                  >
                    {exceedsWalletLimit
                      ? `Exceeds ₹${availableWalletCredit} remaining wallet allowance. Refund ₹${walletDueAmount} on your wallet card or switch to UPI.`
                      : `Wallet card will update from ${walletBalance < 0 ? `-₹${Math.abs(walletBalance)}` : `₹${walletBalance}`} to ${
                          walletBalance - cartSubtotal < 0 ? `-₹${Math.abs(walletBalance - cartSubtotal)}` : `₹${walletBalance - cartSubtotal}`
                        } (₹100 max limit).`}
                  </div>
                )}

                <div className="p-3 bg-white border border-blue-200 rounded-lg flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">Total Payable</span>
                  <span className="font-mono text-base font-bold text-[#1E3A8A] tabular-nums">₹{cartSubtotal}</span>
                </div>

                <button
                  type="button"
                  disabled={placing || exceedsWalletLimit}
                  onClick={() => void handlePlaceOrder()}
                  className={`w-full py-2.5 text-white text-xs font-semibold rounded-lg transition-colors ${
                    exceedsWalletLimit
                      ? 'bg-slate-400 cursor-not-allowed'
                      : 'bg-[#1E3A8A] hover:bg-[#172554] cursor-pointer'
                  }`}
                >
                  {placing
                    ? 'Placing Order...'
                    : exceedsWalletLimit
                    ? 'Wallet Limit Reached — Refund or Use UPI'
                    : 'Place Order & Get Pickup Token'}
                </button>
              </div>
            )}
          </div>

          {isAdmin && (
            <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
              <div className="flex items-center gap-2 pb-3 mb-4 border-b border-blue-200">
                <PlusCircle className="w-4 h-4 text-[#1E3A8A]" />
                <h2 className="font-display text-sm font-semibold text-slate-900">Add Canteen Dish</h2>
              </div>
              <form onSubmit={handleAddDish} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Dish Name</label>
                  <input
                    type="text"
                    value={dishName}
                    onChange={(e) => setDishName(e.target.value)}
                    required
                    placeholder="e.g., Veg Fried Rice"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Category</label>
                    <select
                      value={dishCategory}
                      onChange={(e) => setDishCategory(e.target.value as CanteenMenuItem['category'])}
                      className="w-full px-2 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                    >
                      <option value="Breakfast">Breakfast</option>
                      <option value="Meals">Meals</option>
                      <option value="Snacks">Snacks</option>
                      <option value="Beverages">Beverages</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Price (₹)</label>
                    <input
                      type="number"
                      min={5}
                      value={dishPrice}
                      onChange={(e) => setDishPrice(Number(e.target.value))}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Prep (m)</label>
                    <input
                      type="number"
                      min={1}
                      value={dishPrep}
                      onChange={(e) => setDishPrep(Number(e.target.value))}
                      className="w-full px-2.5 py-2 bg-white border border-blue-200 rounded-lg text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Description</label>
                  <input
                    type="text"
                    value={dishDesc}
                    onChange={(e) => setDishDesc(e.target.value)}
                    placeholder="Short serving description"
                    className="w-full px-3 py-2 bg-white border border-blue-200 rounded-lg text-xs text-slate-900"
                  />
                </div>
                <div className="flex items-center gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-medium">
                  <span className="w-3.5 h-3.5 border border-emerald-700 rounded-[2px] flex items-center justify-center shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-700" />
                  </span>
                  <span>100% Pure Vegetarian Item (College Policy)</span>
                </div>
                <button
                  type="submit"
                  disabled={addingDish}
                  className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {addingDish ? 'Saving...' : 'Add Dish to Menu'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Live Order Queue */}
      <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5">
        <div className="flex items-center justify-between pb-3 mb-4 border-b border-blue-200">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            {isAdmin ? 'Live Kitchen & Counter Token Queue' : 'My Canteen Orders & Pickup Tokens'}
          </h2>
          <span className="text-xs font-mono text-slate-600 tabular-nums">{orders.length} order(s)</span>
        </div>

        <div className="overflow-x-auto bg-white rounded-lg border border-blue-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-blue-50/70 border-b border-blue-200 text-[11px] uppercase tracking-wider text-slate-600">
                <th className="py-2.5 px-3 font-semibold">Pickup Token</th>
                <th className="py-2.5 px-3 font-semibold">Customer</th>
                <th className="py-2.5 px-3 font-semibold">Ordered Items</th>
                <th className="py-2.5 px-3 font-semibold">Payment</th>
                <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-100">
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No canteen orders placed yet.
                  </td>
                </tr>
              ) : (
                orders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-blue-50/40">
                    <td className="py-3 px-3 font-mono font-bold text-[#1E3A8A]">{ord.pickup_token}</td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-900">{ord.customer_name}</div>
                      <div className="font-mono text-[10px] text-slate-500">{ord.roll_or_emp_id}</div>
                    </td>
                    <td className="py-3 px-3 text-slate-700">
                      {ord.items.map((it) => `${it.name} ×${it.quantity}`).join(', ')}
                    </td>
                    <td className="py-3 px-3 text-slate-600">{ord.payment_method}</td>
                    <td className="py-3 px-3 text-right font-mono font-bold tabular-nums text-slate-900">
                      ₹{ord.total_amount}
                    </td>
                    <td
                      className={`py-3 px-3 font-semibold ${
                        ord.status === 'Ready'
                          ? 'text-emerald-700'
                          : ord.status === 'Preparing'
                          ? 'text-amber-700'
                          : ord.status === 'Cancelled'
                          ? 'text-red-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {ord.status}
                    </td>
                    <td className="py-3 px-3 text-right">
                      {isAdmin ? (
                        <div className="inline-flex items-center gap-1.5">
                          {ord.status === 'Placed' && (
                            <button
                              type="button"
                              onClick={() => void handleOrderStatus(ord.id, 'Preparing')}
                              className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold rounded cursor-pointer"
                            >
                              Prepare
                            </button>
                          )}
                          {(ord.status === 'Placed' || ord.status === 'Preparing') && (
                            <button
                              type="button"
                              onClick={() => void handleOrderStatus(ord.id, 'Ready')}
                              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold rounded cursor-pointer"
                            >
                              Mark Ready
                            </button>
                          )}
                          {ord.status === 'Ready' && (
                            <button
                              type="button"
                              onClick={() => void handleOrderStatus(ord.id, 'Picked Up')}
                              className="px-2.5 py-1 bg-[#1E3A8A] hover:bg-[#172554] text-white text-[11px] font-semibold rounded cursor-pointer"
                            >
                              Picked Up
                            </button>
                          )}
                        </div>
                      ) : ord.status === 'Placed' ? (
                        <button
                          type="button"
                          onClick={() => void handleOrderStatus(ord.id, 'Cancelled')}
                          className="px-2.5 py-1 border border-red-300 text-red-700 hover:bg-red-50 text-[11px] font-semibold rounded cursor-pointer"
                        >
                          Cancel
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
