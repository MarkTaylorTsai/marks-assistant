// Small HTTP hardening helpers shared by the endpoints.

class SecurityService {
  constructor() {
    this.rateLimitMap = new Map();
    this.rateLimitWindow = 60 * 1000; // 1 minute
    this.defaultMaxRequests = 10;
  }

  setSecurityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Cache-Control', 'no-store');
  }

  // In-memory, per-instance limiter (serverless instances do not share it, so
  // it only slows down a single noisy client). Returns false if it already
  // answered with 429.
  rateLimit(req, res, { max = this.defaultMaxRequests } = {}) {
    const clientIP = this.getClientIP(req);
    const now = Date.now();
    this.cleanupRateLimit(now);

    let entry = this.rateLimitMap.get(clientIP);
    if (!entry) {
      entry = { count: 0, windowStart: now };
      this.rateLimitMap.set(clientIP, entry);
    }

    if (entry.count >= max) {
      res.setHeader('Retry-After', Math.ceil((entry.windowStart + this.rateLimitWindow - now) / 1000));
      res.status(429).json({ error: 'Too Many Requests' });
      return false;
    }

    entry.count++;
    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - entry.count));
    return true;
  }

  getClientIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) return String(forwarded).split(',')[0].trim();
    return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
  }

  cleanupRateLimit(now = Date.now()) {
    for (const [ip, entry] of this.rateLimitMap.entries()) {
      if (now - entry.windowStart > this.rateLimitWindow) this.rateLimitMap.delete(ip);
    }
  }

  // Throws a 413-style error when Content-Length is over the limit.
  validateRequestSize(req, maxSize = 1024 * 1024) {
    const contentLength = parseInt(req.headers['content-length'] || '0', 10);
    if (contentLength > maxSize) {
      const error = new Error(`Request too large. Maximum size is ${maxSize} bytes.`);
      error.statusCode = 413;
      throw error;
    }
    return true;
  }

  logSecurityEvent(event, details) {
    console.warn('🔒 Security event:', { event, ...details, timestamp: new Date().toISOString() });
  }
}

module.exports = new SecurityService();
