
// routes/produk.js
import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { ensureRoles } from '../middleware/auth.js';
import {
  listProducts,
  createProduct,
  updateProduct,
  toggleProductStatus,
  deleteProduct,
  reorderProducts,
} from '../controller/dashboardProductController.js';

const router = Router();
const ensureProductApiAccess = ensureRoles(['admin', 'owner'], {
  loginPath: '/login',
  api: true,
});

const IMAGE_DIR = path.join(process.cwd(), 'public', 'img');

// simpan ke public/img (biar sesuai dengan src="/img/<nama>")
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, IMAGE_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const base = path
        .basename(file.originalname, ext)
        .replace(/\s+/g, '-')
        .slice(0, 40);
      cb(null, `${Date.now()}-${base}${ext}`);
    }
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => (/^image\//.test(file.mimetype) ? cb(null, true) : cb(new Error('Harus gambar'), false))
});

router.get('/api/produk', ensureProductApiAccess, listProducts);
router.post('/api/produk', ensureProductApiAccess, upload.single('photo'), createProduct);
router.post('/api/produk/:id', ensureProductApiAccess, upload.single('photo'), updateProduct);
router.patch('/api/produk/:id/toggle', ensureProductApiAccess, toggleProductStatus);
router.delete('/api/produk/:id', ensureProductApiAccess, deleteProduct);
router.patch('/api/produk/reorder', ensureProductApiAccess, reorderProducts);

export default router;
