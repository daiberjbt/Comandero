import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Image as ImageIcon, Plus, Search, Star, Tag, Trash2, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { CategoryDefinition, MenuProduct, ProductOption } from '../types/models';
import { formatCOP, generateLocalId, isSafeHttpUrl, roundCOP } from '../utils/currency';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';
import {makeQrThumbnail,qrThumbnailDataUrl} from '../utils/qrThumbnail';

const MenuOffersView=lazy(()=>import('./MenuOffersView').then(m=>({default:m.MenuOffersView})));

const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

async function compressImageToDataUrl(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_MIME.has(file.type)) {
    throw new Error('Formato no permitido. Usa PNG, JPG o WEBP.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('La imagen supera el límite máximo de 5 MB.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('No se pudo procesar la imagen'));
        // Keep a sharp local master in IndexedDB; the smaller public QR copy is generated separately.
        for (const maxDim of [1600, 1400, 1200, 1000, 800, 640]) {
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          for (const quality of [0.90, 0.87, 0.84, 0.80]) {
            const result = canvas.toDataURL('image/jpeg', quality);
            if (result.length <= 350_000) return resolve(result);
          }
        }
        reject(new Error('No se pudo optimizar la imagen sin perder demasiada calidad. Intenta con otra fotografía.'));
      };
      img.onerror = () => reject(new Error('Imagen no válida'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Error leyendo archivo'));
    reader.readAsDataURL(file);
  });
}

/**
 * Crisp custom food illustrations matching the MagicPath Screenshot 2 style.
 */
const DishIllustration: React.FC<{ name: string; categoryName: string }> = ({
  name,
  categoryName,
}) => {
  const n = name.toLowerCase();
  const c = categoryName.toLowerCase();

  // Burger
  if (n.includes('hamburguesa') || n.includes('burger')) {
    return (
      <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
        <path d="M12 28 C12 14 52 14 52 28 Z" fill="#E69D45" />
        <circle cx="24" cy="21" r="1.5" fill="#FDE68A" />
        <circle cx="33" cy="18" r="1.5" fill="#FDE68A" />
        <circle cx="41" cy="22" r="1.5" fill="#FDE68A" />
        <path d="M10 30 Q18 35 26 30 T42 30 T54 30 L54 34 Q42 38 32 34 T10 34 Z" fill="#65A30D" />
        <rect x="11" y="34" width="42" height="6" rx="3" fill="#78350F" />
        <polygon points="18,34 32,42 46,34" fill="#FACC15" />
        <rect x="12" y="42" width="40" height="8" rx="4" fill="#D98A32" />
      </svg>
    );
  }

  // Lemon / Lemonade
  if (n.includes('limonada') || n.includes('limón')) {
    return (
      <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
        <path d="M18 14 Q28 18 26 28 Q16 26 18 14 Z" fill="#65A30D" />
        <path
          d="M22 22 C32 16 48 24 48 36 C48 47 36 52 24 48 C15 44 15 28 22 22 Z"
          fill="#FACC15"
        />
        <path d="M26 28 Q35 24 41 32" stroke="#FEF08A" strokeWidth="3" strokeLinecap="round" fill="none" />
      </svg>
    );
  }

  // Arepa / Empanada
  if (n.includes('arepa') || n.includes('patac') || n.includes('empanada')) {
    return (
      <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
        <circle cx="32" cy="34" r="20" fill="#F1C98D" stroke="#D9A35B" strokeWidth="2.5" />
        <line x1="20" y1="26" x2="34" y2="21" stroke="#B77932" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="18" y1="35" x2="44" y2="27" stroke="#B77932" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="22" y1="43" x2="46" y2="36" stroke="#B77932" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }

  // Coffee
  if (n.includes('café') || n.includes('cafe') || n.includes('tinto') || n.includes('latte')) {
    return (
      <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
        <ellipse cx="30" cy="48" rx="18" ry="4" fill="#D6D3CD" />
        <path d="M16 24 H44 V38 C44 45 38 48 30 48 C22 48 16 45 16 38 Z" fill="#FFFFFF" stroke="#57534E" strokeWidth="2" />
        <path d="M44 27 H49 C52 27 52 36 49 36 H44" fill="none" stroke="#57534E" strokeWidth="2" />
        <ellipse cx="30" cy="24" rx="13" ry="3.5" fill="#78350F" />
      </svg>
    );
  }

  // Drinks / Juice / Beer
  if (c.includes('bebida') || n.includes('jugo') || n.includes('cerveza')) {
    return (
      <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
        <line x1="36" y1="10" x2="32" y2="22" stroke="#E11D48" strokeWidth="3" strokeLinecap="round" />
        <polygon points="20,20 44,20 40,50 24,50" fill="#FDE047" stroke="#CA8A04" strokeWidth="2" />
        <ellipse cx="32" cy="20" rx="12" ry="3" fill="#FEF08A" />
      </svg>
    );
  }

  // Desserts
  if (c.includes('postre') || n.includes('torta') || n.includes('postre')) {
    return (
      <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
        <polygon points="14,34 50,24 50,46 14,46" fill="#FDE68A" stroke="#D97706" strokeWidth="2" />
        <rect x="14" y="34" width="36" height="4" fill="#F59E0B" />
        <circle cx="32" cy="22" r="4" fill="#E11D48" />
      </svg>
    );
  }

  // Default Pot / Casserole (Bandeja paisa, Ajiaco, Platos) matching Screenshot 2
  return (
    <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
      <path d="M12 30 H52 V41 C52 48 44 52 32 52 C20 52 12 48 12 41 Z" fill="#4B5563" />
      <rect x="7" y="29" width="7" height="4" rx="2" fill="#374151" />
      <rect x="50" y="29" width="7" height="4" rx="2" fill="#374151" />
      <ellipse cx="32" cy="30" rx="19" ry="7" fill="#D97706" stroke="#374151" strokeWidth="2" />
      <circle cx="25" cy="29" r="3" fill="#EF4444" />
      <circle cx="35" cy="31" r="3" fill="#22C55E" />
      <circle cx="39" cy="27" r="2.5" fill="#FDE047" />
      <circle cx="29" cy="32" r="2" fill="#FDE047" />
    </svg>
  );
};

export const MenuManagerView: React.FC<{
  onNavigate: (tab: NavTab) => void;
  onOpenConflicts: () => void;
}> = ({ onNavigate, onOpenConflicts }) => {
  const { restaurant, products, role, saveProduct, deleteProduct, saveCategories } = useComandero();

  const [showOffers,setShowOffers]=useState(false);
  const [selectedCat, setSelectedCat] = useState('all');
  const [search, setSearch] = useState('');
  const [editingProduct, setEditingProduct] = useState<MenuProduct | null>(null);
  const [formError, setFormError] = useState('');
  const [newCatName, setNewCatName] = useState('');
  const [showCatManager, setShowCatManager] = useState(false);

  useEffect(() => {
    if (!editingProduct) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditingProduct(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingProduct]);

  const categoryNames=useMemo(()=>new Map(restaurant.categories.map(c=>[c.id,c.name])),[restaurant.categories]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCat !== 'all' && p.categoryId !== selectedCat) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [products, selectedCat, search]);

  const openNewProduct = () => {
    setFormError('');
    setEditingProduct({
      id: generateLocalId('prod'),
      restaurantId: restaurant.id,
      name: '',
      description: '',
      categoryId: restaurant.categories[0]?.id || 'cat_fuertes',
      price: 15000,
      available: true,
      favorite: false,
      variants: [],
      addons: [],
      deleted: false,
      version: 1,
      updatedAtMs: Date.now(),
    });
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct || !editingProduct.name.trim()) return;
    setFormError('');
    const rawUrl = (editingProduct.imageUrl || '').trim();
    if (rawUrl && !isSafeHttpUrl(rawUrl)) {
      setFormError('La URL externa de la imagen debe iniciar con https:// y ser válida.');
      return;
    }
    try {
      const qrThumbnailJpeg=editingProduct.localImageDataUrl&&editingProduct.qrThumbnailJpeg===undefined?await makeQrThumbnail(editingProduct.localImageDataUrl):editingProduct.qrThumbnailJpeg;
      await saveProduct({
        ...editingProduct,
        qrThumbnailJpeg,
        name: editingProduct.name.trim(),
        description: editingProduct.description?.trim(),
        imageUrl: rawUrl || undefined,
        price: Math.max(0, roundCOP(editingProduct.price)),
      });
      setEditingProduct(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No se pudo guardar el producto.');
    }
  };

  const handleAddCategory = async () => {
    const clean = newCatName.trim().slice(0, 40);
    if (!clean) return;
    const next: CategoryDefinition[] = [
      ...restaurant.categories,
      { id: generateLocalId('cat'), name: clean },
    ];
    await saveCategories(next);
    setNewCatName('');
  };

  return (
    <div className="space-y-5">
      <KpiHeaderRow
        title="Tu carta"
        subtitle="Organiza los platos y precios de tu restaurante."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
      />

      {role==='admin'&&<div className="flex flex-wrap gap-2"><button className={`rounded-xl px-4 py-2 text-sm font-semibold ${!showOffers?'bg-[#FFD768] text-[#1C1917]':'border border-[#E7DFD1] dark:border-[#35302A]'}`} aria-pressed={!showOffers} onClick={()=>setShowOffers(false)}>Mis platos</button><button className={`rounded-xl px-4 py-2 text-sm font-semibold ${showOffers?'bg-[#FFD768] text-[#1C1917]':'border border-[#E7DFD1] dark:border-[#35302A]'}`} aria-pressed={showOffers} onClick={()=>{setEditingProduct(null);setShowOffers(true);}}>Promociones y combos · Pro</button></div>}
      {role==='admin'&&showOffers?<Suspense fallback={<p>Cargando promociones…</p>}><MenuOffersView/></Suspense>:null}
      <div hidden={role==='admin'&&showOffers}>
      {/* Main White Card matching MagicPath Screenshot 2 */}
      <div className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight text-[#1C1917] dark:text-[#F4EFE6]">
              Mis platos
            </h2>
            {role === 'admin' && (
              <button
                onClick={() => setShowCatManager(!showCatManager)}
                title="Administrar categorías"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F6F3EC] dark:bg-[#292521] text-[11px] font-semibold text-[#6E675F] dark:text-[#BFB7AC]"
              >
                <Tag className="w-3 h-3" />
                <span>Categorías</span>
              </button>
            )}
          </div>

          {role === 'admin' && (
            <button
              onClick={openNewProduct}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-sm font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo plato</span>
            </button>
          )}
        </div>

        {showCatManager && role === 'admin' && (
          <div className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] border border-[#EBE6DC] dark:border-[#35302A] p-3.5 space-y-3">
            <div className="flex flex-wrap gap-2">
              {restaurant.categories.map((cat) => (
                <span
                  key={cat.id}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-medium"
                >
                  <span>{cat.name}</span>
                  {restaurant.categories.length > 1 && (
                    <button
                      onClick={() =>
                        saveCategories(restaurant.categories.filter((c) => c.id !== cat.id))
                      }
                      className="text-[#991B1B]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex gap-2 max-w-sm">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="Nueva categoría..."
                className="min-w-0 flex-1 px-3 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412] text-xs"
              />
              <button
                onClick={handleAddCategory}
                className="px-3.5 py-1.5 rounded-xl bg-[#1C1917] text-white text-xs font-semibold shrink-0"
              >
                Agregar
              </button>
            </div>
          </div>
        )}

        {/* Search Input matching Screenshot 2 */}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-[#8C847B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar platos..."
            aria-label="Buscar platos en la carta"
            className="w-full pl-10 pr-10 py-2.5 rounded-2xl bg-white dark:bg-[#161412] border border-[#EAE5DA] dark:border-[#35302A] text-sm text-[#1C1917] dark:text-[#F4EFE6] placeholder:text-[#8C847B]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Limpiar búsqueda"
              className="w-8 h-8 rounded-full flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 text-[#6E675F] hover:bg-[#F3EFE7] dark:hover:bg-[#292521]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Category Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            onClick={() => setSelectedCat('all')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
              selectedCat === 'all'
                ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                : 'bg-[#F3EFE7] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC]'
            }`}
          >
            Todos
          </button>
          {restaurant.categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedCat(c.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                selectedCat === c.id
                  ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                  : 'bg-[#F3EFE7] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC]'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-dashed border-[#DFD7C8] dark:border-[#35302A] p-8 text-center space-y-2.5">
            <p className="text-sm font-medium text-[#6E675F] dark:text-[#A8A095]">
              No hay platos que coincidan con tu búsqueda o categoría.
            </p>
            {(search || selectedCat !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedCat('all');
                }}
                className="px-4 py-2 rounded-full bg-[#FFD768] text-[#1C1917] text-xs font-semibold"
              >
                Ver todos los platos
              </button>
            )}
          </div>
        ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {filtered.map((prod) => {
            const catName =
              categoryNames.get(prod.categoryId) || 'Platos';
            const thumb = qrThumbnailDataUrl(prod.qrThumbnailJpeg) || prod.localImageDataUrl || (isSafeHttpUrl(prod.imageUrl) ? prod.imageUrl : '');

            return (
              <div
                key={prod.id}
                onClick={() => {
                  if (role === 'admin') {
                    setFormError('');
                    setEditingProduct({ ...prod });
                  }
                }}
                className={`rounded-[20px] bg-[#F6F3EC] dark:bg-[#26221E] p-4 flex flex-col justify-between gap-3 text-left transition-all ${
                  role === 'admin' ? 'cursor-pointer hover:bg-[#EFEBE2] dark:hover:bg-[#2D2823]' : ''
                } ${!prod.available ? 'opacity-60' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={prod.name}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-2xl object-cover border border-[#E6E0D4] dark:border-[#35302A]"
                    />
                  ) : (
                    <DishIllustration name={prod.name} categoryName={catName} />
                  )}

                  {role === 'admin' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        saveProduct({ ...prod, favorite: !prod.favorite });
                      }}
                      aria-label="Destacar plato"
                      className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/60 dark:hover:bg-black/20"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          prod.favorite ? 'text-[#E5A820] fill-[#FFD768]' : 'text-[#C2BAB0]'
                        }`}
                      />
                    </button>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs text-[#6E675F] dark:text-[#A8A095]">{catName}</span>
                    {!prod.available && (
                      <span className="text-[10px] font-semibold text-[#991B1B] bg-[#FDECEC] px-1.5 py-0.5 rounded-md">
                        Agotado
                      </span>
                    )}
                  </div>
                  <h3 className="font-bold text-[15px] text-[#1C1917] dark:text-[#F4EFE6] leading-snug mt-0.5 line-clamp-2">
                    {prod.name}
                  </h3>
                  <div className="font-bold text-[15px] tabular-nums text-[#1C1917] dark:text-[#F4EFE6] mt-1.5">
                    {formatCOP(prod.price)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>

      {/* Product Editor Modal */}
      {editingProduct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingProduct.name ? 'Editar plato' : 'Nuevo plato'}
        >
          <form
            onSubmit={handleSaveModal}
            className="w-full max-w-lg rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-[#EFE9DF] dark:border-[#35302A] flex items-center justify-between">
              <h3 className="font-bold text-base">
                {editingProduct.name ? 'Editar plato' : 'Nuevo plato'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                aria-label="Cerrar editor de plato"
                className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#292521]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Nombre *</label>
                  <input
                    type="text"
                    required
                    value={editingProduct.name}
                    onChange={(e) =>
                      setEditingProduct({ ...editingProduct, name: e.target.value.slice(0, 100) })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Precio (COP) *</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editingProduct.price}
                    onChange={(e) =>
                      setEditingProduct({
                        ...editingProduct,
                        price: Math.max(0, roundCOP(Number(e.target.value))),
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Categoría</label>
                  <select
                    value={editingProduct.categoryId}
                    onChange={(e) =>
                      setEditingProduct({ ...editingProduct, categoryId: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                  >
                    {restaurant.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-semibold block mb-1">Estado</label>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingProduct({
                        ...editingProduct,
                        available: !editingProduct.available,
                      })
                    }
                    className={`w-full py-2 rounded-xl font-semibold ${
                      editingProduct.available
                        ? 'bg-[#DCEAD8] text-[#166534]'
                        : 'bg-[#FDECEC] text-[#991B1B]'
                    }`}
                  >
                    {editingProduct.available ? 'Disponible' : 'Agotado'}
                  </button>
                </div>
              </div>

              <div>
                <label className="font-semibold block mb-1">Descripción</label>
                <textarea
                  rows={2}
                  value={editingProduct.description || ''}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      description: e.target.value.slice(0, 300),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                />
              </div>

              {/* Local Compressed Image or HTTPS URL */}
              <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] p-3 space-y-2 border border-[#E6E0D4] dark:border-[#35302A]">
                <label className="font-semibold flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Foto del plato</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setFormError('');
                      try {
                        const dataUrl = await compressImageToDataUrl(file);
                        setEditingProduct(current=>current?.id===editingProduct.id?{...current,localImageDataUrl:dataUrl,qrThumbnailJpeg:undefined}:current);
                      } catch (err) {
                        setFormError(err instanceof Error ? err.message : 'Imagen no válida');
                      } finally {
                        e.target.value = '';
                      }
                    }}
                    className="text-[11px] w-full max-w-full min-w-0 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-[#EFEAE0] file:text-xs file:font-semibold"
                  />
                  {(editingProduct.localImageDataUrl || qrThumbnailDataUrl(editingProduct.qrThumbnailJpeg)) && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditingProduct({ ...editingProduct, localImageDataUrl: undefined, qrThumbnailJpeg:null })
                      }
                      className="text-rose-700 underline"
                    >
                      Quitar foto
                    </button>
                  )}
                </div>
                {(editingProduct.localImageDataUrl || qrThumbnailDataUrl(editingProduct.qrThumbnailJpeg)) && <img className="h-24 w-32 rounded-xl object-cover" alt="Vista previa de la foto" src={editingProduct.localImageDataUrl || qrThumbnailDataUrl(editingProduct.qrThumbnailJpeg)}/>}
                <p className="text-xs opacity-75">La miniatura se muestra en la carta QR después de guardar y sincronizar con Plan Pro. La foto original optimizada permanece en este dispositivo.</p>
                {editingProduct.localImageDataUrl && editingProduct.qrThumbnailJpeg===null && <button type="button" className="text-xs underline" onClick={()=>setEditingProduct({...editingProduct,qrThumbnailJpeg:undefined})}>Publicar foto guardada al guardar</button>}
                <input
                  type="url"
                  value={editingProduct.imageUrl || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, imageUrl: e.target.value })
                  }
                  placeholder="O URL externa HTTPS..."
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#201D1A]"
                />
                {formError && (
                  <p className="text-[11px] text-[#991B1B] font-medium">{formError}</p>
                )}
              </div>

              {/* Variants */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Variantes</span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingProduct({
                        ...editingProduct,
                        variants: [
                          ...editingProduct.variants,
                          { id: generateLocalId('var'), name: 'Nueva variante', extraPrice: 0 },
                        ],
                      })
                    }
                    className="text-[#9A6B06] font-semibold"
                  >
                    + Agregar variante
                  </button>
                </div>
                {editingProduct.variants.map((v, idx) => (
                  <div key={v.id} className="flex gap-2 items-center">
                    <input
                      type="text"
                      value={v.name}
                      onChange={(e) => {
                        const next = [...editingProduct.variants];
                        next[idx] = { ...v, name: e.target.value };
                        setEditingProduct({ ...editingProduct, variants: next });
                      }}
                      className="min-w-0 flex-1 px-2.5 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                    />
                    <input
                      type="number"
                      value={v.extraPrice}
                      onChange={(e) => {
                        const next = [...editingProduct.variants];
                        next[idx] = { ...v, extraPrice: roundCOP(Number(e.target.value)) };
                        setEditingProduct({ ...editingProduct, variants: next });
                      }}
                      className="w-20 sm:w-24 shrink-0 px-2.5 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingProduct({
                          ...editingProduct,
                          variants: editingProduct.variants.filter((x) => x.id !== v.id),
                        })
                      }
                      className="text-rose-700 shrink-0 p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Addons */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Adiciones / Complementos</span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingProduct({
                        ...editingProduct,
                        addons: [
                          ...editingProduct.addons,
                          { id: generateLocalId('add'), name: 'Adición', extraPrice: 3000 },
                        ],
                      })
                    }
                    className="text-[#9A6B06] font-semibold"
                  >
                    + Agregar adición
                  </button>
                </div>
                {editingProduct.addons.map((a: ProductOption, idx: number) => (
                  <div key={a.id} className="flex gap-2 items-center">
                    <input
                      type="text"
                      value={a.name}
                      onChange={(e) => {
                        const next = [...editingProduct.addons];
                        next[idx] = { ...a, name: e.target.value };
                        setEditingProduct({ ...editingProduct, addons: next });
                      }}
                      className="min-w-0 flex-1 px-2.5 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                    />
                    <input
                      type="number"
                      value={a.extraPrice}
                      onChange={(e) => {
                        const next = [...editingProduct.addons];
                        next[idx] = { ...a, extraPrice: roundCOP(Number(e.target.value)) };
                        setEditingProduct({ ...editingProduct, addons: next });
                      }}
                      className="w-20 sm:w-24 shrink-0 px-2.5 py-1.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingProduct({
                          ...editingProduct,
                          addons: editingProduct.addons.filter((x) => x.id !== a.id),
                        })
                      }
                      className="text-rose-700 shrink-0 p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 border-t border-[#EFE9DF] dark:border-[#35302A] flex flex-wrap items-center justify-between gap-2">
              {products.some((p) => p.id === editingProduct.id) ? (
                <button
                  type="button"
                  onClick={async () => {
                    await deleteProduct(editingProduct.id);
                    setEditingProduct(null);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#FDECEC] text-[#991B1B] text-xs font-semibold shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Eliminar</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex gap-2 shrink-0 ml-auto">
                <button
                  type="button"
                  onClick={() => setEditingProduct(null)}
                  className="px-4 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] text-xs font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold"
                >
                  Guardar plato
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
      </div>
    </div>
  );
};
