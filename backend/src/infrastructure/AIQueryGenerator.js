// Infrastructure Layer - AI Query Generator
// Uses OpenAI to generate SQL queries based on payload and response structure

const axios = require('axios');
const fs = require('fs');
const path = require('path');
const config = require('../config');

/** Module-level caches for successfully loaded immutable schema artifacts only. */
let cachedSqlMigration = null; // { content: string } | null when not yet successfully loaded
let cachedJsonMigration = null; // { content: string } | null when not yet successfully loaded
let cachedBusinessRules = null;

class AIQueryGenerator {
  constructor() {
    this.apiKey = config.openai?.apiKey || process.env.OPENAI_API_KEY;
    this.baseUrl = 'https://api.openai.com/v1';
    
    if (!this.apiKey) {
      console.warn('[AIQueryGenerator] ⚠️  OPENAI_API_KEY not configured. AI query generation will be disabled.');
      console.warn('[AIQueryGenerator] To enable AI query generation, set OPENAI_API_KEY in Railway.');
    } else {
      console.log('[AIQueryGenerator] ✅ Initialized with OpenAI API');
      console.log('[AIQueryGenerator] API Key configured:', !!this.apiKey);
    }
  }

  /**
   * Load migration files to provide schema context to AI.
   * Caches only successful reads; failed reads are not cached.
   * @returns {string} Migration file content
   */
  loadMigrationFiles() {
    if (cachedSqlMigration) {
      return cachedSqlMigration.content;
    }

    try {
      const migrationPath = path.join(__dirname, '../../database/migrations/001_initial_schema.sql');
      const migrationContent = fs.readFileSync(migrationPath, 'utf8');
      cachedSqlMigration = { content: migrationContent };
      return migrationContent;
    } catch (error) {
      console.error('[AIQueryGenerator] Error loading migration files:', error);
      // Do not cache failed reads
      return '';
    }
  }

  /**
   * Load migration JSON file from multiple possible paths.
   * Caches only successful reads; misses/failures are not cached.
   * @returns {string} Migration JSON content or empty string if not found
   */
  loadMigrationJson() {
    if (cachedJsonMigration) {
      return cachedJsonMigration.content;
    }

    // Try multiple possible paths for migration JSON
    const possiblePaths = [
      path.join(__dirname, '../../migrations/directory-migration.json'),
      path.join(__dirname, '../../../migrations/directory-migration.json'),
      path.join(process.cwd(), 'migrations/directory-migration.json'),
      path.join(process.cwd(), 'backend/migrations/directory-migration.json'),
      path.join(__dirname, '../../backend/migrations/directory-migration.json')
    ];
    
    for (const migrationJsonPath of possiblePaths) {
      try {
        if (fs.existsSync(migrationJsonPath)) {
          const content = fs.readFileSync(migrationJsonPath, 'utf8');
          console.log('[AIQueryGenerator] ✅ Loaded migration JSON from:', migrationJsonPath);
          cachedJsonMigration = { content };
          return content;
        }
      } catch (error) {
        // Continue to next path — do not cache partial failures
        continue;
      }
    }
    
    console.warn('[AIQueryGenerator] ⚠️  Migration JSON file not found in any of these paths:');
    possiblePaths.forEach(p => console.warn('  -', p));
    // Do not cache miss
    return '';
  }

  /**
   * Shared Chat Completions request (gpt-6-luna enrichment pattern).
   * @param {string} prompt
   * @param {number} maxCompletionTokens
   * @param {string} logLabel
   * @returns {Promise<string>} Raw model text
   */
  async postChatCompletion(prompt, maxCompletionTokens, logLabel) {
    const requestBody = {
      model: 'gpt-6-luna',
      messages: [{
        role: 'user',
        content: prompt
      }],
      temperature: 0.3,
      reasoning_effort: 'none',
      max_completion_tokens: maxCompletionTokens
    };

    console.log(`[AIQueryGenerator] ========== ${logLabel} ==========`);
    console.log('[AIQueryGenerator] Prompt length:', prompt.length, 'characters');
    console.log('[AIQueryGenerator] Request body size:', JSON.stringify(requestBody).length, 'bytes');

    const apiUrl = `${this.baseUrl}/chat/completions`;
    const response = await axios.post(
      apiUrl,
      requestBody,
      {
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        timeout: 30000
      }
    );

    console.log('[AIQueryGenerator] ========== API RESPONSE ==========');
    console.log('[AIQueryGenerator] Status:', response.status, response.statusText);
    console.log('[AIQueryGenerator] Response has choices:', !!response.data?.choices);

    const generatedText = response.data?.choices?.[0]?.message?.content?.trim();
    if (!generatedText) {
      console.error('[AIQueryGenerator] ❌ No SQL query in response');
      console.error('[AIQueryGenerator] Response data:', JSON.stringify(response.data, null, 2));
      throw new Error('No SQL query generated from OpenAI API');
    }

    console.log('[AIQueryGenerator] ✅ Generated text received, length:', generatedText.length, 'characters');
    console.log('[AIQueryGenerator] Generated text preview (first 300 chars):', generatedText.substring(0, 300));
    return generatedText;
  }

  /**
   * Generate SQL query using AI based on payload and response structure
   * @param {Object} payload - Request payload from microservice
   * @param {Object} responseTemplate - Response template structure
   * @param {string} requesterService - Name of the requesting microservice
   * @returns {Promise<string>} Generated SQL query
   */
  async generateQuery(payload, responseTemplate, requesterService) {
    if (!this.apiKey) {
      throw new Error('AI query generation is not available. OPENAI_API_KEY is not configured.');
    }

    try {
      const migrationContent = this.loadMigrationFiles();
      const prompt = this.buildPrompt(payload, responseTemplate, requesterService, migrationContent);

      console.log('[AIQueryGenerator] Requester service:', requesterService);
      const generatedText = await this.postChatCompletion(prompt, 2000, 'GENERATING SQL QUERY');
      const sqlQuery = this.extractSQL(generatedText);

      console.log('[AIQueryGenerator] ✅ Generated SQL query:', sqlQuery.substring(0, 200) + '...');
      return sqlQuery;

    } catch (error) {
      console.error('[AIQueryGenerator] Error generating query:', error);
      if (error.response) {
        console.error('[AIQueryGenerator] OpenAI API error:', error.response.status, error.response.statusText);
        console.error('[AIQueryGenerator] Error data:', JSON.stringify(error.response.data, null, 2));
      }
      throw new Error(`Failed to generate SQL query: ${error.message}`);
    }
  }

  /**
   * Generate SQL query for batch requests with cursor-based pagination
   * @param {Object} payload - Request payload
   * @param {Object} responseTemplate - Response template
   * @param {string} requesterService - Requester service name
   * @param {string|null} cursor - Cursor for pagination (null for first page)
   * @param {number} pageSize - Number of records per page (default: 1000)
   * @returns {Promise<string>} Generated SQL query with pagination
   */
  async generateBatchQuery(payload, responseTemplate, requesterService, cursor, pageSize = 1000) {
    if (!this.apiKey) {
      throw new Error('AI query generation is not available. OPENAI_API_KEY is not configured.');
    }

    try {
      const migrationContent = this.loadMigrationFiles();
      const prompt = this.buildBatchPrompt(payload, responseTemplate, requesterService, migrationContent, cursor, pageSize);

      console.log('[AIQueryGenerator] Cursor:', cursor || 'null (first page)');
      console.log('[AIQueryGenerator] Page size:', pageSize);
      const generatedText = await this.postChatCompletion(prompt, 2000, 'GENERATING BATCH SQL QUERY');
      const sqlQuery = this.extractSQL(generatedText);
      console.log('[AIQueryGenerator] ✅ Generated batch SQL query:', sqlQuery.substring(0, 200) + '...');
      return sqlQuery;

    } catch (error) {
      console.error('[AIQueryGenerator] Error generating batch query:', error);
      throw new Error(`Failed to generate batch SQL query: ${error.message}`);
    }
  }

  /**
   * Generate COUNT query for total_records in batch requests
   * @param {Object} payload - Request payload
   * @param {Object} responseTemplate - Response template
   * @param {string} requesterService - Requester service name
   * @returns {Promise<string>} Generated COUNT SQL query
   */
  async generateCountQuery(payload, responseTemplate, requesterService) {
    if (!this.apiKey) {
      throw new Error('AI query generation is not available. OPENAI_API_KEY is not configured.');
    }

    try {
      const migrationContent = this.loadMigrationFiles();
      const prompt = this.buildCountPrompt(payload, responseTemplate, requesterService, migrationContent);

      const generatedText = await this.postChatCompletion(prompt, 1000, 'GENERATING COUNT QUERY');
      // Count path historically used a distinct empty-content error string
      if (!generatedText) {
        throw new Error('No COUNT query generated from OpenAI API');
      }

      const sqlQuery = this.extractSQL(generatedText);
      console.log('[AIQueryGenerator] ✅ Generated COUNT query:', sqlQuery.substring(0, 200) + '...');
      return sqlQuery;

    } catch (error) {
      console.error('[AIQueryGenerator] Error generating COUNT query:', error);
      // Preserve prior error wrapping; map empty-content from shared helper
      if (error.message === 'No SQL query generated from OpenAI API') {
        throw new Error(`Failed to generate COUNT query: No COUNT query generated from OpenAI API`);
      }
      throw new Error(`Failed to generate COUNT query: ${error.message}`);
    }
  }

  /**
   * Build prompt for batch query generation with cursor-based pagination
   */
  buildBatchPrompt(payload, responseTemplate, requesterService, migrationContent, cursor, pageSize) {
    const migrationJsonContent = this.loadMigrationJson();
    const businessRules = this.getBusinessRules();
    const requestJson = JSON.stringify(
      { requester_service: requesterService, payload, response: responseTemplate },
      null,
      2
    );

    return `PostgreSQL SELECT-only query builder. Output SQL only (no markdown/explanation).

SCHEMA (SQL Migration):
${migrationContent}

SCHEMA (JSON Migration):
${migrationJsonContent}

REQUEST:
${requestJson}

${businessRules}

BATCH PAGINATION:
- Cursor-based pagination; cursor=${cursor || 'null (first page)'}; page_size=${pageSize}
- ${cursor ? `WHERE id > $1 (cursor='${cursor}')` : 'No cursor WHERE (first page)'}
- ORDER BY id ASC (or PK); LIMIT ${pageSize}
- ${cursor ? 'Use $1 for cursor' : 'No cursor parameter'}
- Include columns needed for the response template; parameterized $n; JOINs as needed; SELECT only.

SQL:`;
  }

  /**
   * Build prompt for COUNT query generation
   */
  buildCountPrompt(payload, responseTemplate, requesterService, migrationContent) {
    const migrationJsonContent = this.loadMigrationJson();
    const businessRules = this.getBusinessRules();
    const requestJson = JSON.stringify(
      { requester_service: requesterService, payload, response: responseTemplate },
      null,
      2
    );

    return `PostgreSQL SELECT COUNT-only query builder. Output SQL only (no markdown/explanation).

SCHEMA (SQL Migration):
${migrationContent}

SCHEMA (JSON Migration):
${migrationJsonContent}

REQUEST:
${requestJson}

${businessRules}

COUNT REQUIREMENTS:
- SELECT COUNT(*) matching payload filters (same WHERE as data query; no cursor/LIMIT)
- No nested aggregates; no json_agg/array_agg inside COUNT
- Count base table rows only if JOINs used in data query
- SELECT only

SQL:`;
  }

  /**
   * Get business rules for query generation (cached; static content).
   * @returns {string} Business rules text
   */
  getBusinessRules() {
    if (cachedBusinessRules) {
      return cachedBusinessRules;
    }

    cachedBusinessRules = `
BUSINESS RULES:
1. Field Mappings:
   - user_id → employee_id (employees table)
   - employee_id → employee_id (employees table)
   - company_id → company_id (companies table)
   - learner_id → employee_id (employees table)
   - name → full_name (employees table)
   - employee_name → full_name (employees table)
   - current_role → current_role_in_company (employees table)
   - target_role → target_role_in_company (employees table)
   - role_type → role_type (employee_roles table, may need JOIN)
   - approver → employee_id of employee with DECISION_MAKER role (employee_roles table)
   - primary_hr_contact → hr_contact_name, hr_contact_email (companies table)
   - company_size → Calculate from COUNT of employees in companies table
   - date_registered → created_at (companies table)
   - website_url → domain (companies table, may need to format as URL)
   - max_test_attempts → max_attempts (companies table)
   - passing_grade → passing_grade (companies table)
   - exercises_limit → exercises_limited (companies table)

2. Hierarchy Queries:
   - For hierarchy (departments → teams → employees):
     * Query departments with LEFT JOIN to teams
     * Query teams with LEFT JOIN to employees
     * Use JSON aggregation (json_agg) to build nested structure
     * Example structure: departments array, each with teams array, each with employees array
   - Department manager: Find employee with DEPARTMENT_MANAGER role in employee_roles
   - Team manager: Find employee with TEAM_MANAGER role in employee_roles

3. Employee Data:
   - role_type: JOIN with employee_roles table, may have multiple roles (use array_agg)
   - completed_courses: Query from external service or leave empty array if not in DB
   - courses_taught: Query from external service or leave empty array if not in DB
   - manager_id: Query from employee_managers table (relationship_type = 'team_manager' or 'department_manager')

4. Company Data:
   - approver: Find employee with DECISION_MAKER role in employee_roles for the company
   - If no approver found, set to null or empty string

5. Query Patterns:
   - Single company: WHERE companies.id = $1 (from payload.company_id)
   - All companies: Omit WHERE clause or use WHERE 1=1
   - Single employee: WHERE employees.employee_id = $1 (from payload.employee_id)
   - Multiple employees: WHERE employees.employee_id = ANY($1::text[]) or IN clause

6. Aggregations:
   - Use json_agg() for arrays (hierarchy, employees, teams)
   - Use array_agg() for simple arrays (role_types)
   - Use COUNT() for company_size
   - Use COALESCE() for NULL handling

7. Response Structure:
   - If response template has "hierarchy" array, build nested JSON structure
   - If response template has single object, return single row
   - If response template has array at root, return multiple rows
`;
    return cachedBusinessRules;
  }

  /**
   * Build prompt for AI query generation
   */
  buildPrompt(payload, responseTemplate, requesterService, migrationContent) {
    const migrationJsonContent = this.loadMigrationJson();
    const businessRules = this.getBusinessRules();
    const requestJson = JSON.stringify(
      { requester_service: requesterService, payload, response: responseTemplate },
      null,
      2
    );

    return `PostgreSQL SELECT-only query builder. Output SQL only (no markdown/explanation).

SCHEMA (SQL Migration):
${migrationContent}

SCHEMA (JSON Migration):
${migrationJsonContent}

REQUEST:
${requestJson}

${businessRules}

REQUIREMENTS:
1. Parameterized $1, $2, … for payload values
2. Map response template fields to DB columns via business rules
3. JOINs: employees→companies, departments→companies, teams→departments, employee_roles→employees, employee_teams→employees/teams, employee_managers→employees
4. Hierarchy: json_agg nested JSON; COALESCE for NULLs
5. SELECT only; WHERE from payload filters (company_id, employee_id, etc.)

SQL:`;
  }

  /**
   * Extract SQL query from AI response (removes markdown, explanations, etc.)
   * @param {string} aiResponse - Raw AI response
   * @returns {string} Clean SQL query
   */
  extractSQL(aiResponse) {
    // Remove markdown code blocks
    let sql = aiResponse.replace(/```sql\n?/gi, '').replace(/```\n?/g, '');
    
    // Remove explanations before/after query
    const sqlMatch = sql.match(/(SELECT.*?;)/is);
    if (sqlMatch) {
      sql = sqlMatch[1];
    }

    // Clean up whitespace
    sql = sql.trim();

    // If no semicolon, add one
    if (!sql.endsWith(';')) {
      sql += ';';
    }

    return sql;
  }

  /**
   * Validate generated SQL query for safety
   * @param {string} sql - SQL query to validate
   * @returns {boolean} True if valid
   */
  validateSQL(sql) {
    // Basic validation - prevent dangerous operations
    // IMPORTANT: Use word boundaries so we don't block column names like "created_at"
    const dangerousKeywords = ['DROP', 'DELETE', 'TRUNCATE', 'ALTER', 'CREATE', 'INSERT', 'UPDATE'];
    const upperSQL = sql.toUpperCase();
    
    for (const keyword of dangerousKeywords) {
      const pattern = new RegExp(`\\b${keyword}\\b`, 'i');
      if (pattern.test(upperSQL)) {
        console.error(`[AIQueryGenerator] ⚠️  Dangerous keyword detected as standalone word: ${keyword}`);
        return false;
      }
    }

    // Must be a SELECT query
    if (!upperSQL.trim().startsWith('SELECT')) {
      console.error('[AIQueryGenerator] ⚠️  Query must start with SELECT');
      return false;
    }

    return true;
  }
}

/** Test-only: clear schema/business-rule caches between cases. */
AIQueryGenerator._resetSchemaCachesForTests = function resetSchemaCachesForTests() {
  cachedSqlMigration = null;
  cachedJsonMigration = null;
  cachedBusinessRules = null;
};

module.exports = AIQueryGenerator;
