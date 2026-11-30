/**
 * Requirement-level regression for buildProjectSummariesPrompt (Candidate A static optimization).
 * Asserts business requirements and dynamic-section byte equality (not LLM output quality).
 * Isolation: config mocked; no network; no real API key required for prompt building.
 *
 * Frozen dynamic sections: __fixtures__/projectSummaries.dynamicSections.v1.json
 * Captured against the pre-Phase-13 (original) buildProjectSummariesPrompt.
 * Do not regenerate to make an optimized implementation pass.
 */

jest.mock('../../config', () => ({
  openai: { apiKey: 'test-fake-openai-key-not-real' }
}));

const fs = require('fs');
const path = require('path');
const OpenAIAPIClient = require('../../infrastructure/OpenAIAPIClient');

const FROZEN_DYNAMIC = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '__fixtures__', 'projectSummaries.dynamicSections.v1.json'),
    'utf8'
  )
);

function extractDynamicRepoSection(prompt) {
  const startMark = 'REPOSITORY DATA:\n';
  const endMark = '\nTASK:\n';
  const start = prompt.indexOf(startMark);
  const end = prompt.indexOf(endMark);
  if (start < 0) throw new Error('REPOSITORY DATA missing');
  if (end < 0) throw new Error('TASK missing');
  return prompt.slice(start + startMark.length, end);
}

function makeRepo(i, overrides = {}) {
  return {
    name: overrides.name || `repo-${i}`,
    description:
      overrides.description !== undefined
        ? overrides.description
        : `Description for repository ${i}`,
    language: overrides.language || (i % 2 ? 'Python' : 'JavaScript'),
    stargazers_count: overrides.stargazers_count ?? i,
    forks_count: overrides.forks_count ?? Math.floor(i / 2),
    html_url: overrides.html_url || `https://github.com/user/repo-${i}`,
    created_at: overrides.created_at || '2020-01-01T00:00:00Z',
    updated_at: overrides.updated_at || '2024-01-01T00:00:00Z',
    topics: overrides.topics || ['web', 'api'],
    fork: overrides.fork || false,
    is_fork: overrides.is_fork || false,
    is_private: overrides.is_private || false,
    ...overrides
  };
}

const fixtures = {
  one: [makeRepo(1)],
  five: Array.from({ length: 5 }, (_, i) => makeRepo(i + 1)),
  ten: Array.from({ length: 10 }, (_, i) => makeRepo(i + 1)),
  twenty: Array.from({ length: 20 }, (_, i) => makeRepo(i + 1)),
  twenty_five: Array.from({ length: 25 }, (_, i) => makeRepo(i + 1)),
  forked: [
    makeRepo(1, { name: 'upstream-lib', fork: true, is_fork: true }),
    makeRepo(2, {
      name: 'my-fork-app',
      is_fork: true,
      fork: true,
      language: 'Go'
    })
  ],
  missing_optional: [
    { name: 'bare-repo' },
    { name: 'lang-only', language: 'Rust' },
    { full_name: 'org/unnamed-full', description: 'Has full_name only' }
  ],
  long_descriptions: [
    makeRepo(1, { description: 'L'.repeat(800) }),
    makeRepo(2, { description: 'M'.repeat(1200), language: 'TypeScript' })
  ],
  similar_names_tech: [
    makeRepo(1, {
      name: 'api-service',
      description: 'REST API service',
      language: 'TypeScript',
      topics: ['api', 'nodejs']
    }),
    makeRepo(2, {
      name: 'api-service-v2',
      description: 'REST API service v2',
      language: 'TypeScript',
      topics: ['api', 'nodejs']
    }),
    makeRepo(3, {
      name: 'api-gateway',
      description: 'API gateway for microservices',
      language: 'TypeScript',
      topics: ['api', 'gateway']
    })
  ],
  private_and_topics: [
    makeRepo(1, {
      name: 'secret-app',
      is_private: true,
      topics: ['internal', 'secure']
    })
  ],
  empty_array: []
};

function expectBusinessRequirements(prompt) {
  expect(prompt).toContain(
    'You are a technical documentation AI assistant specializing in creating clear, professional project summaries for software repositories.'
  );

  expect(prompt.toLowerCase()).toMatch(/github repositories/);
  expect(prompt.toLowerCase()).toMatch(/professional profile/);
  expect(prompt.toLowerCase()).toMatch(/technical contributions/);
  expect(prompt.toLowerCase()).toMatch(/expertise/);

  expect(prompt).toMatch(/For EACH repository listed above/i);
  expect(prompt).toMatch(/UNIQUE/i);
  expect(prompt).toMatch(/concise/i);
  expect(prompt).toMatch(/professional summary/i);

  expect(prompt).toMatch(/purpose and main functionality/i);
  expect(prompt).toMatch(/name/i);
  expect(prompt).toMatch(/description/i);
  expect(prompt).toMatch(/language/i);

  expect(prompt).toMatch(/technologies, frameworks, or tools/i);
  expect(prompt).toMatch(/primary language/i);

  expect(prompt).toMatch(/business value or technical significance/i);
  expect(prompt).toMatch(/THIS SPECIFIC project/i);

  expect(prompt).toMatch(/forked repositories/i);
  expect(prompt).toMatch(/contribution to an existing project/i);

  expect(prompt).toMatch(/do not use generic descriptions|no generic descriptions/i);
  expect(prompt).toMatch(/repository data above/i);

  expect(prompt).toMatch(/2-3 sentences/i);
  expect(prompt).toMatch(/maximum 200 words/i);

  expect(prompt.toLowerCase()).toMatch(/professional/);
  expect(prompt.toLowerCase()).toMatch(/technical/);
  expect(prompt.toLowerCase()).toMatch(/work profile/);

  expect(prompt).toMatch(/what THIS SPECIFIC project does/i);
  expect(prompt).toMatch(/why it matters/i);
  expect(prompt).toMatch(/key technologies/i);

  expect(prompt).toMatch(/each summary must (be different|differ)/i);

  // JSON contract — original field requirement; must NOT introduce "fields only"
  expect(prompt).toMatch(
    /valid JSON array with objects containing "repository_name" and "summary" fields/i
  );
  expect(prompt).not.toMatch(/fields only/i);

  expect(prompt).toContain(
    '[{"repository_name": "project-name", "summary": "Unique professional description specific to this project..."}]'
  );

  expect(prompt.toLowerCase()).toMatch(/valid json only/);
  expect(prompt.toLowerCase()).toMatch(/no markdown/);
  expect(prompt.toLowerCase()).toMatch(/no explanations/);
  expect(prompt.toLowerCase()).toMatch(/no additional text/);

  expect(prompt).toContain(
    'Now generate UNIQUE project summaries for each repository listed above:'
  );
}

describe('ProjectSummariesPrompt requirement regression', () => {
  let client;

  beforeEach(() => {
    client = new OpenAIAPIClient();
  });

  describe('A. Business requirements', () => {
    test('all original requirements present on one-repo fixture', () => {
      expectBusinessRequirements(client.buildProjectSummariesPrompt(fixtures.one));
    });

    test('JSON example format preserved exactly', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.one);
      expect(prompt).toContain(
        `Example format: [{"repository_name": "project-name", "summary": "Unique professional description specific to this project..."}]`
      );
    });
  });

  describe('B. Dynamic repository behavior', () => {
    test('one repository includes all standard fields', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.one);
      expect(prompt).toContain('1. repo-1');
      expect(prompt).toContain('Description: Description for repository 1');
      // makeRepo(1): i%2 → Python; forks_count 0 is falsy so Forks line is omitted (original behavior)
      expect(prompt).toContain('Primary Language: Python');
      expect(prompt).toContain('Stars: 1');
      expect(prompt).not.toContain('Forks:');
      expect(prompt).toContain('URL: https://github.com/user/repo-1');
      expect(prompt).toContain('Created: 2020-01-01T00:00:00Z');
      expect(prompt).toContain('Last Updated: 2024-01-01T00:00:00Z');
      expect(prompt).toContain('Topics: web, api');
    });

    test('missing optional metadata omits lines; full_name fallback; defaults', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.missing_optional);
      expect(prompt).toContain('1. bare-repo\n\n');
      expect(prompt).toContain('2. lang-only');
      expect(prompt).toContain('Primary Language: Rust');
      expect(prompt).not.toMatch(/2\. lang-only\n   Description:/);
      expect(prompt).toContain('3. org/unnamed-full');
      expect(prompt).toContain('Description: Has full_name only');
    });

    test('forked repositories emit Type line', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.forked);
      expect(prompt).toContain('upstream-lib');
      expect(prompt).toContain(
        'Type: Forked repository (contribution to existing project)'
      );
      expect(prompt).toContain('my-fork-app');
      expect(prompt).toContain('Primary Language: Go');
    });

    test('private visibility and topics', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.private_and_topics);
      expect(prompt).toContain('Visibility: Private repository');
      expect(prompt).toContain('Topics: internal, secure');
    });

    test('descriptions remain untruncated', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.long_descriptions);
      expect(prompt).toContain('L'.repeat(800));
      expect(prompt).toContain('M'.repeat(1200));
    });

    test('similar names and technologies all listed', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.similar_names_tech);
      expect(prompt).toContain('api-service\n');
      expect(prompt).toContain('api-service-v2');
      expect(prompt).toContain('api-gateway');
      expect(prompt).toContain('Primary Language: TypeScript');
    });

    test('repository limit 20: twenty includes repo-20; twenty_five excludes repo-21+', () => {
      const p20 = client.buildProjectSummariesPrompt(fixtures.twenty);
      const p25 = client.buildProjectSummariesPrompt(fixtures.twenty_five);
      expect(p20).toContain('20. repo-20');
      expect(p20).not.toContain('repo-21');
      expect(p25).toContain('20. repo-20');
      expect(p25).not.toContain('repo-21');
      expect(p25).not.toContain('repo-25');
      expect(extractDynamicRepoSection(p20)).toBe(extractDynamicRepoSection(p25));
    });

    test('five and ten repository counts', () => {
      const p5 = client.buildProjectSummariesPrompt(fixtures.five);
      const p10 = client.buildProjectSummariesPrompt(fixtures.ten);
      expect(p5).toContain('5. repo-5');
      expect(p5).not.toContain('6. repo-6');
      expect(p10).toContain('10. repo-10');
      expect(p10).not.toContain('11. repo-11');
    });

    test('empty array yields empty dynamic section', () => {
      const prompt = client.buildProjectSummariesPrompt(fixtures.empty_array);
      expect(extractDynamicRepoSection(prompt)).toBe('');
    });
  });

  describe('C. Dynamic data equivalence (frozen pre-Phase-13 snapshots)', () => {
    test.each(Object.keys(fixtures))(
      'fixture %s dynamic sections byte-identical to frozen original',
      (key) => {
        expect(FROZEN_DYNAMIC).toHaveProperty(key);
        const prompt = client.buildProjectSummariesPrompt(fixtures[key]);
        expect(extractDynamicRepoSection(prompt)).toBe(FROZEN_DYNAMIC[key]);
      }
    );
  });
});
