// middleware/auth.js
export function ensureAuth(req, res, next) {
  if (req.session?.user) return next();
  return res.redirect('/login');
}

export function ensureGuest(req, res, next) {
  if (req.session?.user) return res.redirect('/dashboard');
  return next();
}

// opsional: inject user ke template
export function bindUserToLocals(req, res, next) {
  res.locals.currentUser = req.session?.user || null;
  const base = req.baseUrl || '';
  const pathPart = req.path === '/' ? '' : req.path;
  const fullPath = (base + pathPart) || '/';
  res.locals.currentPath = fullPath;
  next();
}
