import {
  getRememberCookie,
  resolveRememberToken,
  setRememberCookie,
  clearRememberCookie,
} from '../services/rememberMe.js';

export const restoreSessionFromRememberMe = async (req, res, next) => {
  try {
    if (req.session?.user) {
      return next();
    }

    const token = getRememberCookie(req);
    if (!token) {
      return next();
    }

    const resolution = await resolveRememberToken({
      token,
      userAgent: req.get('User-Agent'),
      ip: req.ip,
    });

    if (!resolution) {
      clearRememberCookie(res);
      return next();
    }

    req.session.user = resolution.user;
    setRememberCookie(res, resolution.token);
    return next();
  } catch (error) {
    console.error('Remember-me restore error:', error);
    try {
      clearRememberCookie(res);
    } catch (noop) {
      // ignore
    }
    return next();
  }
};
