/**
 * Authentication / authorization regression for fill-content-metrics path.
 * - Exercises exported authMiddleware with mocked AuthFactory (no real nAuth).
 * - Characterizes unexported index.js middleware via mirrored helpers + source snapshots.
 * No production source changes. No external auth/HTTP.
 */

jest.mock('../../infrastructure/auth/AuthFactory');
jest.mock('../../shared/nAuthCoordinatorRevalidate', () => ({
  isSensitiveNAuthRequest: jest.fn(() => true),
  revalidateNAuthAccessTokenViaCoordinator: jest.fn(),
  buildUserFromCoordinatorResponse: jest.fn()
}));

const fs = require('fs');
const path = require('path');
const AuthFactory = require('../../infrastructure/auth/AuthFactory');
const {
  authMiddleware,
  adminOnlyMiddleware
} = require('../../shared/authMiddleware');
const {
  revalidateNAuthAccessTokenViaCoordinator,
  buildUserFromCoordinatorResponse,
  isSensitiveNAuthRequest
} = require('../../shared/nAuthCoordinatorRevalidate');

/**
 * Mirrors index.js normalizeCoordinatorBodyTokenToAuthorization (characterization copy).
 * Keep in sync with production; source snapshot tests guard drift.
 */
function normalizeCoordinatorBodyTokenToAuthorization(req, res, next) {
  const existingAuthHeader = req.headers.authorization || req.headers.Authorization || '';
  const hasAuthorizationHeader =
    typeof existingAuthHeader === 'string' && existingAuthHeader.trim() !== '';
  const bodyToken = req.body?.payload?.access_token;
  const hasPayloadAccessToken =
    typeof bodyToken === 'string' && bodyToken.trim() !== '';

  if (!hasAuthorizationHeader && hasPayloadAccessToken) {
    req.headers.authorization = `Bearer ${bodyToken.trim()}`;
  }
  next();
}

/**
 * Mirrors index.js adminOrSkillsEngineCareerPathMiddleware + helper (characterization copy).
 */
function isSkillsEngineCareerPathUpdateEnvelope(body) {
  if (!body || typeof body !== 'object') return false;
  const requesterService = String(body.requester_service || '').toLowerCase();
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : null;
  if (!payload) return false;
  const action = String(payload.action || '').toLowerCase();
  const hasSkillsEngineRequester =
    requesterService.includes('skills') && requesterService.includes('engine');
  const isCareerPathAction =
    action.includes('career') &&
    action.includes('path') &&
    (action.includes('competenc') || action.includes('update'));
  const hasUserId =
    typeof payload.user_id === 'string' ||
    typeof payload.userId === 'string' ||
    typeof payload.employee_id === 'string' ||
    typeof payload.employeeId === 'string';
  const competencies =
    payload.career_path_competencies ??
    payload.careerPathCompetencies ??
    payload.competencies;
  const hasCompetenciesArray = Array.isArray(competencies);
  return hasSkillsEngineRequester && isCareerPathAction && hasUserId && hasCompetenciesArray;
}

function adminOrSkillsEngineCareerPathMiddleware(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      requester_service: 'directory_service',
      response: { error: 'Authentication required' }
    });
  }
  if (req.user.isSystemAdmin === true) {
    return next();
  }
  if (isSkillsEngineCareerPathUpdateEnvelope(req.body)) {
    return next();
  }
  return res.status(403).json({
    requester_service: 'directory_service',
    response: { error: 'Access denied. Admin privileges required.' }
  });
}

describe('fill-content-metrics auth regression', () => {
  let mockProvider;

  function mockRes() {
    const res = {
      statusCode: 200,
      body: null,
      headers: {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
      setHeader(k, v) {
        this.headers[k] = v;
      }
    };
    return res;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AUTH_MODE = 'nauth';
    mockProvider = {
      extractTokenFromHeaders: jest.fn(),
      validateToken: jest.fn()
    };
    AuthFactory.create.mockReturnValue(mockProvider);
    // resetAuthProvider between tests
    const { resetAuthProvider } = require('../../shared/authMiddleware');
    resetAuthProvider();
  });

  describe('source snapshots (unexported index middleware still present)', () => {
    const indexSrc = fs.readFileSync(
      path.join(__dirname, '../../index.js'),
      'utf8'
    );

    test('fill-content-metrics chain includes normalize, skip revalidation, auth, admin gate', () => {
      expect(indexSrc).toContain('normalizeCoordinatorBodyTokenToAuthorization');
      expect(indexSrc).toContain('skipCoordinatorRevalidationForFillContentMetrics');
      expect(indexSrc).toContain('adminOrSkillsEngineCareerPathMiddleware');
      expect(indexSrc).toMatch(
        /app\.post\(\s*['"]\/api\/fill-content-metrics['"]/
      );
    });

    test('payload.access_token normalization still maps to Bearer', () => {
      expect(indexSrc).toContain('payload?.access_token');
      expect(indexSrc).toContain("req.headers.authorization = `Bearer ${normalizedToken}`");
    });
  });

  describe('payload.access_token normalization', () => {
    test('maps payload.access_token to Authorization when header missing', () => {
      const req = {
        headers: {},
        body: { payload: { access_token: 'synth-token-abc' } }
      };
      const next = jest.fn();
      normalizeCoordinatorBodyTokenToAuthorization(req, {}, next);
      expect(req.headers.authorization).toBe('Bearer synth-token-abc');
      expect(next).toHaveBeenCalled();
    });

    test('does not overwrite existing Authorization header', () => {
      const req = {
        headers: { authorization: 'Bearer existing' },
        body: { payload: { access_token: 'ignored' } }
      };
      const next = jest.fn();
      normalizeCoordinatorBodyTokenToAuthorization(req, {}, next);
      expect(req.headers.authorization).toBe('Bearer existing');
    });
  });

  describe('authMiddleware', () => {
    test('missing Bearer token returns 401', async () => {
      mockProvider.extractTokenFromHeaders.mockReturnValue(null);
      const req = { headers: {}, method: 'POST', path: '/api/fill-content-metrics', baseUrl: '' };
      const res = mockRes();
      await authMiddleware(req, res, jest.fn());
      expect(res.statusCode).toBe(401);
      expect(res.body.response.error).toMatch(/Authentication required/i);
    });

    test('invalid Bearer token returns 401', async () => {
      mockProvider.extractTokenFromHeaders.mockReturnValue('bad');
      mockProvider.validateToken.mockResolvedValue({
        valid: false,
        expired: false,
        error: 'Invalid token'
      });
      isSensitiveNAuthRequest.mockReturnValue(true);
      const req = {
        headers: { authorization: 'Bearer bad' },
        method: 'POST',
        path: '/api/fill-content-metrics',
        baseUrl: '',
        skipCoordinatorRevalidation: true
      };
      const res = mockRes();
      await authMiddleware(req, res, jest.fn());
      expect(res.statusCode).toBe(401);
    });

    test('valid token with skipCoordinatorRevalidation sets req.user (admin path prep)', async () => {
      mockProvider.extractTokenFromHeaders.mockReturnValue('good');
      mockProvider.validateToken.mockResolvedValue({
        valid: true,
        user: { directoryUserId: 'u1', isSystemAdmin: true, organizationId: 'o1' }
      });
      const req = {
        headers: { authorization: 'Bearer good' },
        method: 'POST',
        path: '/api/fill-content-metrics',
        baseUrl: '',
        skipCoordinatorRevalidation: true
      };
      const res = mockRes();
      const next = jest.fn();
      await authMiddleware(req, res, next);
      expect(next).toHaveBeenCalled();
      expect(req.user.isSystemAdmin).toBe(true);
      expect(revalidateNAuthAccessTokenViaCoordinator).not.toHaveBeenCalled();
    });

    test('service signature alone does not authenticate (no Bearer → 401)', async () => {
      mockProvider.extractTokenFromHeaders.mockReturnValue(null);
      const req = {
        headers: {
          'x-service-name': 'assessment-service',
          'x-signature': 'synthetic-signature-not-sufficient'
        },
        method: 'POST',
        path: '/api/fill-content-metrics',
        baseUrl: ''
      };
      const res = mockRes();
      await authMiddleware(req, res, jest.fn());
      expect(res.statusCode).toBe(401);
    });
  });

  describe('adminOrSkillsEngineCareerPathMiddleware', () => {
    test('missing req.user returns 401', () => {
      const res = mockRes();
      adminOrSkillsEngineCareerPathMiddleware({ user: null, body: {} }, res, jest.fn());
      expect(res.statusCode).toBe(401);
    });

    test('valid non-admin token returns 403 for Assessment fetch-policy envelope', () => {
      const res = mockRes();
      const next = jest.fn();
      adminOrSkillsEngineCareerPathMiddleware(
        {
          user: { directoryUserId: 'u1', isSystemAdmin: false, organizationId: 'o1' },
          body: {
            requester_service: 'assessment-service',
            payload: { action: 'fetch-policy' },
            response: { answer: '' }
          }
        },
        res,
        next
      );
      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    test('admin user proceeds unchanged', () => {
      const next = jest.fn();
      const res = mockRes();
      adminOrSkillsEngineCareerPathMiddleware(
        {
          user: { isSystemAdmin: true, directoryUserId: 'admin' },
          body: { requester_service: 'assessment-service', payload: {}, response: {} }
        },
        res,
        next
      );
      expect(next).toHaveBeenCalled();
    });

    test('Skills Engine career-path exception remains intact for non-admin', () => {
      const next = jest.fn();
      const res = mockRes();
      adminOrSkillsEngineCareerPathMiddleware(
        {
          user: { isSystemAdmin: false, directoryUserId: 'u1', organizationId: 'o1' },
          body: {
            requester_service: 'skills-engine-service',
            payload: {
              action: 'update career path competencies',
              user_id: '55555555-5555-5555-5555-555555555555',
              career_path_competencies: [{ name: 'JavaScript' }]
            },
            response: {}
          }
        },
        res,
        next
      );
      expect(next).toHaveBeenCalled();
      expect(res.statusCode).toBe(200);
    });

    test('Skills Engine Update user profile does NOT get career-path exception (403)', () => {
      const res = mockRes();
      adminOrSkillsEngineCareerPathMiddleware(
        {
          user: { isSystemAdmin: false, directoryUserId: 'u1', organizationId: 'o1' },
          body: {
            requester_service: 'skills-engine-service',
            payload: {
              action: 'Update user profile',
              user_id: '55555555-5555-5555-5555-555555555555',
              competencies: [{ name: 'JavaScript', level: 3 }]
            },
            response: {}
          }
        },
        res,
        jest.fn()
      );
      expect(res.statusCode).toBe(403);
    });
  });

  describe('adminOnlyMiddleware baseline', () => {
    test('non-admin denied', () => {
      const res = mockRes();
      adminOnlyMiddleware({ user: { isSystemAdmin: false } }, res, jest.fn());
      expect(res.statusCode).toBe(403);
    });
  });
});
