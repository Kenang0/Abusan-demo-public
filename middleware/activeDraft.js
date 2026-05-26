import { getActiveDraft } from '../services/orderDrafts.js';

export async function redirectToActiveDraft(req, res, next) {
  const userId = req.session?.user?.id;
  if (!userId) return next();

  const allowedPaths = new Set([
    '/cart',
    '/api/draft/current',
    '/api/draft/ensure',
    '/api/draft/item',
    '/api/draft/meta',
    '/api/draft/checkout',
    '/api/draft/abandon',
  ]);

  if (allowedPaths.has(req.path)) {
    return next();
  }

  try {
    const draft = await getActiveDraft(userId);
    const shouldLockToCart = draft && (
      (Array.isArray(draft.items) && draft.items.length > 0)
      || draft.status === 'editable_by_cashier'
    );
    if (shouldLockToCart) {
      return res.redirect('/cart');
    }
  } catch (error) {
    console.error('Gagal memeriksa draft aktif:', error);
  }

  return next();
}
