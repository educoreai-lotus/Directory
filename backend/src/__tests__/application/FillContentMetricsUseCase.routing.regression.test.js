/**
 * FillContentMetricsUseCase routing + soft-failure regression.
 * Mocks pg Pool, AIQueryGenerator, and Skills Engine repositories.
 * No real PostgreSQL / OpenAI / HTTP.
 */

const mockPoolQuery = jest.fn();

jest.mock('pg', () => ({
  Pool: jest.fn().mockImplementation(() => ({
    query: mockPoolQuery,
    end: jest.fn(),
    on: jest.fn()
  }))
}));

jest.mock('../../config', () => ({
  databaseUrl: 'postgres://synthetic:synthetic@127.0.0.1:5432/synthetic_test_db',
  databaseSsl: false,
  openai: { apiKey: 'test-fake-openai-key-not-real' }
}));

const mockGenerateQuery = jest.fn();
const mockValidateSQL = jest.fn().mockReturnValue(true);
const mockGenerateBatchQuery = jest.fn();
const mockGenerateCountQuery = jest.fn();

jest.mock('../../infrastructure/AIQueryGenerator', () =>
  jest.fn().mockImplementation(() => ({
    generateQuery: mockGenerateQuery,
    validateSQL: mockValidateSQL,
    generateBatchQuery: mockGenerateBatchQuery,
    generateCountQuery: mockGenerateCountQuery
  }))
);

jest.mock('../../infrastructure/EmployeeRepository', () =>
  jest.fn().mockImplementation(() => ({
    findById: jest.fn().mockResolvedValue(null)
  }))
);

jest.mock('../../infrastructure/EmployeeCareerPathRepository', () =>
  jest.fn().mockImplementation(() => ({
    upsertCompetencies: jest.fn()
  }))
);

jest.mock('../../infrastructure/EmployeeSkillsRepository', () =>
  jest.fn().mockImplementation(() => ({
    updateSkillLevels: jest.fn()
  }))
);

const FillContentMetricsUseCase = require('../../application/FillContentMetricsUseCase');
const {
  ASSESSMENT_FETCH_POLICY,
  COURSE_BUILDER_SUBMIT_FEEDBACK,
  CONTENT_STUDIO_POST_PUBLISH,
  LEARNING_ANALYTICS_BATCH,
  LEARNING_ANALYTICS_ON_DEMAND,
  MANAGEMENT_REPORTING,
  SKILLS_ENGINE_CAREER_PATH,
  SKILLS_ENGINE_UPDATE_PROFILE
} = require('../fixtures/aiQueryGenerator/phase31-envelopes');

describe('FillContentMetricsUseCase routing regression', () => {
  let useCase;

  beforeEach(() => {
    jest.clearAllMocks();
    mockValidateSQL.mockReturnValue(true);
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    useCase = new FillContentMetricsUseCase();
  });

  function expectAiBypassed() {
    expect(mockGenerateQuery).not.toHaveBeenCalled();
  }

  // -----------------------------------------------------------------------
  // Deterministic bypass paths
  // -----------------------------------------------------------------------
  describe('deterministic handlers bypass AIQueryGenerator', () => {
    test('Learning Analytics batch does not call generateQuery', async () => {
      // Batch handler uses static SQL + COUNT via pool; empty rows soft-complete
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 })
        .mockResolvedValueOnce({ rows: [{ count: '0' }], rowCount: 1 });

      const result = await useCase.execute(LEARNING_ANALYTICS_BATCH);
      expectAiBypassed();
      expect(mockGenerateBatchQuery).not.toHaveBeenCalled();
      expect(result.requester_service).toBe('LearningAnalytics');
      expect(result.payload).toEqual(LEARNING_ANALYTICS_BATCH.payload);
      expect(result.response).toBeDefined();
    });

    test('Learning Analytics on-demand does not call generateQuery', async () => {
      const result = await useCase.execute(LEARNING_ANALYTICS_ON_DEMAND);
      expectAiBypassed();
      expect(result.requester_service).toBe('LearningAnalytics');
      // empty company → soft empty template
      expect(result.response).toEqual(LEARNING_ANALYTICS_ON_DEMAND.response);
    });

    test('Management Reporting does not call generateQuery', async () => {
      const result = await useCase.execute(MANAGEMENT_REPORTING);
      expectAiBypassed();
      expect(result.requester_service).toBe('managementreporting');
      expect(mockPoolQuery).toHaveBeenCalled();
    });

    test('Skills Engine career-path competencies bypasses AI (empty competencies short-circuit)', async () => {
      const result = await useCase.execute(SKILLS_ENGINE_CAREER_PATH);
      expectAiBypassed();
      expect(result.response.success).toBe(true);
      expect(result.response.message).toMatch(/No competencies/i);
    });

    test('Skills Engine Update user profile bypasses AI (empty competencies short-circuit)', async () => {
      const result = await useCase.execute(SKILLS_ENGINE_UPDATE_PROFILE);
      expectAiBypassed();
      expect(result.response.success).toBe(true);
      expect(result.response.message).toMatch(/No competencies/i);
    });
  });

  // -----------------------------------------------------------------------
  // Phase 31 peer envelopes → generic AI fallback
  // -----------------------------------------------------------------------
  describe('Phase 31 peer envelopes reach generic AI fallback', () => {
    test('Assessment fetch-policy calls generateQuery and maps answer soft-empty when SQL empty', async () => {
      mockGenerateQuery.mockResolvedValue(
        'SELECT passing_grade, max_attempts FROM companies LIMIT 1;'
      );
      mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 0 });

      const result = await useCase.execute(ASSESSMENT_FETCH_POLICY);

      expect(mockGenerateQuery).toHaveBeenCalledTimes(1);
      expect(mockGenerateQuery.mock.calls[0][0]).toEqual(ASSESSMENT_FETCH_POLICY.payload);
      expect(mockGenerateQuery.mock.calls[0][1]).toEqual(ASSESSMENT_FETCH_POLICY.response);
      expect(mockGenerateQuery.mock.calls[0][2]).toBe('assessment-service');
      expect(result.response).toEqual({ answer: '' });
    });

    test('Assessment fetch-policy: row without answer column leaves answer empty (mapping characterization)', async () => {
      mockGenerateQuery.mockResolvedValue(
        'SELECT passing_grade, max_attempts FROM companies LIMIT 1;'
      );
      mockPoolQuery.mockResolvedValue({
        rows: [{ passing_grade: 70, max_attempts: 3 }],
        rowCount: 1
      });

      const result = await useCase.execute(ASSESSMENT_FETCH_POLICY);
      expect(mockGenerateQuery).toHaveBeenCalled();
      // Template key is "answer"; DB columns do not map → soft keep default
      expect(result.response.answer).toBe('');
      expect(result.response.passing_grade).toBeUndefined();
    });

    test('Course Builder submit_feedback calls generateQuery; empty template soft-returns {}', async () => {
      mockGenerateQuery.mockResolvedValue('SELECT 1 AS ok;');
      mockPoolQuery.mockResolvedValue({ rows: [{ ok: 1 }], rowCount: 1 });

      const result = await useCase.execute(COURSE_BUILDER_SUBMIT_FEEDBACK);
      expect(mockGenerateQuery).toHaveBeenCalledTimes(1);
      expect(mockGenerateQuery.mock.calls[0][2]).toBe('course-builder-service');
      expect(result.response).toEqual({});
      expect(result.payload.action).toBe('submit_feedback');
    });

    test('Content Studio post-publish calls generateQuery; empty template soft-returns {}', async () => {
      mockGenerateQuery.mockResolvedValue('SELECT 1 AS ok;');
      mockPoolQuery.mockResolvedValue({ rows: [{ ok: 1 }], rowCount: 1 });

      const result = await useCase.execute(CONTENT_STUDIO_POST_PUBLISH);
      expect(mockGenerateQuery).toHaveBeenCalledTimes(1);
      expect(mockGenerateQuery.mock.calls[0][2]).toBe('content-studio');
      expect(result.response).toEqual({});
      expect(result.payload.status).toBe('archived');
    });
  });

  // -----------------------------------------------------------------------
  // Soft-failure + parameter extraction characterization
  // -----------------------------------------------------------------------
  describe('soft-failure and extractParameters characterization', () => {
    test('AI generateQuery failure returns empty response template (no throw)', async () => {
      mockGenerateQuery.mockRejectedValue(new Error('No SQL query generated from OpenAI API'));
      const result = await useCase.execute(ASSESSMENT_FETCH_POLICY);
      expect(result.response).toEqual({ answer: '' });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    test('validateSQL false triggers soft empty response', async () => {
      mockGenerateQuery.mockResolvedValue('INSERT INTO x VALUES (1);');
      mockValidateSQL.mockReturnValue(false);
      const result = await useCase.execute(COURSE_BUILDER_SUBMIT_FEEDBACK);
      expect(result.response).toEqual({});
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    test('SQL execution failure returns empty response template', async () => {
      mockGenerateQuery.mockResolvedValue('SELECT 1;');
      mockPoolQuery.mockRejectedValue(new Error('relation does not exist'));
      const result = await useCase.execute(CONTENT_STUDIO_POST_PUBLISH);
      expect(result.response).toEqual({});
    });

    test('extractParameters maps $N placeholders to payload key order (known limitation)', () => {
      const sql = 'SELECT * FROM employees WHERE employee_id = $1 AND company_id = $2';
      const params = useCase.extractParameters(
        {
          employee_id: 'emp-1',
          company_id: 'co-1',
          extra: 'ignored-unless-more-placeholders'
        },
        sql
      );
      // Current behavior: uses Object.keys(payload) index alignment — NOT name-aware binding
      expect(params).toEqual(['emp-1', 'co-1']);
    });

    test('extractParameters documents org-isolation weakness: no automatic company_id injection', () => {
      const sql = 'SELECT * FROM companies WHERE id = $1';
      const params = useCase.extractParameters({ action: 'fetch-policy', exam_type: 'postcourse' }, sql);
      // First payload key is "action", not a tenant id — characterizes weak binding
      expect(params[0]).toBe('fetch-policy');
    });
  });
});
