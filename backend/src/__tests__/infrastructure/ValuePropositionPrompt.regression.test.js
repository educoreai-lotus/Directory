/**
 * Requirement-level regression for buildValuePropositionPrompt.
 * Asserts business requirements in the generated prompt text (not LLM output quality).
 * Isolation: config mocked; no network; no real API key required for prompt building.
 */

jest.mock('../../config', () => ({
  openai: { apiKey: 'test-fake-openai-key-not-real' }
}));

const OpenAIAPIClient = require('../../infrastructure/OpenAIAPIClient');

describe('ValuePropositionPrompt requirement regression', () => {
  let client;

  const fixtures = {
    progression: {
      full_name: 'Ada Lovelace',
      current_role_in_company: 'Engineer',
      target_role_in_company: 'Staff Engineer',
      company_name: 'Acme Corp'
    },
    sameTarget: {
      full_name: 'Ada Lovelace',
      current_role_in_company: 'Engineer',
      target_role_in_company: 'Engineer',
      company_name: 'Acme Corp'
    },
    nullTarget: {
      full_name: 'Ada Lovelace',
      current_role_in_company: 'Engineer',
      target_role_in_company: null,
      company_name: 'Acme Corp'
    },
    missingTarget: {
      full_name: 'Ada Lovelace',
      current_role_in_company: 'Engineer',
      company_name: 'Acme Corp'
    },
    emptyTarget: {
      full_name: 'Ada Lovelace',
      current_role_in_company: 'Engineer',
      target_role_in_company: '',
      company_name: 'Acme Corp'
    },
    missingName: {
      full_name: null,
      current_role_in_company: 'Engineer',
      target_role_in_company: 'Staff Engineer',
      company_name: 'Acme Corp'
    },
    missingCompany: {
      full_name: 'Ada Lovelace',
      current_role_in_company: 'Engineer',
      target_role_in_company: 'Staff Engineer',
      company_name: null
    },
    missingCurrentRole: {
      full_name: 'Ada Lovelace',
      current_role_in_company: null,
      target_role_in_company: 'Staff Engineer',
      company_name: 'Acme Corp'
    },
    longNames: {
      full_name: 'Alexandria Catherine Montgomery-Whitfield III',
      current_role_in_company:
        'Senior Principal Solutions Architect and Platform Engineering Lead',
      target_role_in_company:
        'Director of Enterprise Platform Architecture and Cloud Strategy',
      company_name:
        'International Consolidated Technology Solutions Holdings Group LLC'
    }
  };

  beforeEach(() => {
    client = new OpenAIAPIClient();
  });

  function expectSharedRequirements(prompt, name, companyName) {
    expect(prompt).toContain(
      'You are a professional HR and career development AI assistant specializing in creating value propositions for employee career progression.'
    );

    // Tone (may be combined into one instruction)
    expect(prompt.toLowerCase()).toMatch(/professional/);
    expect(prompt.toLowerCase()).toMatch(/encouraging/);
    expect(prompt.toLowerCase()).toMatch(/clear/);
    expect(prompt.toLowerCase()).toMatch(/motivating/);
    expect(prompt.toLowerCase()).toMatch(/concise/);
    expect(prompt.toLowerCase()).toMatch(/employee profile/);

    // Three strategic opening examples
    expect(prompt).toContain(`${name} plays a key role in`);
    expect(prompt).toContain(
      `In their current position at ${companyName}, ${name} contributes to`
    );
    expect(prompt).toContain(
      `${name} supports the success of ${companyName} through`
    );
    expect(prompt).toMatch(/do NOT start with "currently works as"/i);

    // Length + format
    expect(prompt).toMatch(/2-3 sentences/i);
    expect(prompt).toMatch(/maximum 150 words/i);
    expect(prompt.toLowerCase()).toMatch(/plain text/);
    expect(prompt.toLowerCase()).toMatch(/no markdown/);
    expect(prompt.toLowerCase()).toMatch(/no code blocks/);
    expect(prompt.toLowerCase()).toMatch(/no bullet points/);

    // Bio separation / future focus
    expect(prompt).toMatch(/Bio/i);
    expect(prompt.toLowerCase()).toMatch(/career history/);
    expect(prompt.toLowerCase()).toMatch(/technical skills/);
    expect(prompt.toLowerCase()).toMatch(/github/);
    expect(prompt.toLowerCase()).toMatch(/linkedin/);
    expect(prompt.toLowerCase()).toMatch(/background/);
    expect(prompt.toLowerCase()).toMatch(/responsibilities/);
    expect(prompt.toLowerCase()).toMatch(/future potential/);
    expect(prompt.toLowerCase()).toMatch(/organizational impact/);
    expect(prompt.toLowerCase()).toMatch(/development path/);
    expect(prompt.toLowerCase()).toMatch(/future trajectory/);
    expect(prompt.toLowerCase()).toMatch(/not their past|not the past|not the employee's past/);
    expect(prompt.toLowerCase()).toMatch(/value they bring/);

    expect(prompt).toContain(`Now generate a value proposition statement for ${name}:`);
  }

  test('1. target role different from current role — progression branch', () => {
    const info = fixtures.progression;
    const prompt = client.buildValuePropositionPrompt(info);

    expectSharedRequirements(prompt, info.full_name, info.company_name);
    expect(prompt).toContain(`- Target Role: ${info.target_role_in_company}`);
    expect(prompt).toContain(
      `States that ${info.full_name} will be upgraded to work as ${info.target_role_in_company}`
    );
    expect(prompt).toContain(
      `Explains the value ${info.full_name} brings to ${info.company_name} and their potential impact in the target role`
    );
    expect(prompt).toContain(
      `${info.full_name} will be upgraded to work as ${info.target_role_in_company}, where they will bring [value/impact] to the organization.`
    );
    expect(prompt).not.toContain('no career progression planned');
    expect(prompt).not.toContain('continuing in their current role');
  });

  test('2. target role identical to current role — no-progression branch', () => {
    const info = fixtures.sameTarget;
    const prompt = client.buildValuePropositionPrompt(info);

    expectSharedRequirements(prompt, info.full_name, info.company_name);
    expect(prompt).toContain(
      'Target Role: Same as current role (no career progression planned)'
    );
    expect(prompt).toContain(
      `Notes that ${info.full_name} is continuing in their current role`
    );
    expect(prompt).toContain(
      `Explains the value ${info.full_name} brings to ${info.company_name} in their current role and their organizational impact`
    );
    expect(prompt).toContain(
      `In their current position at ${info.company_name}, ${info.full_name} contributes to [strategic area] and brings [value/impact] to the organization.`
    );
    expect(prompt).not.toContain('will be upgraded to work as');
  });

  test('3. null target role — no-progression branch', () => {
    const prompt = client.buildValuePropositionPrompt(fixtures.nullTarget);
    expect(prompt).toContain(
      'Target Role: Same as current role (no career progression planned)'
    );
    expect(prompt).toContain('continuing in their current role');
  });

  test('4. missing target role — no-progression branch', () => {
    const prompt = client.buildValuePropositionPrompt(fixtures.missingTarget);
    expect(prompt).toContain(
      'Target Role: Same as current role (no career progression planned)'
    );
    expect(prompt).toContain('continuing in their current role');
  });

  test('5. empty target role — treated as no progression (|| null)', () => {
    const prompt = client.buildValuePropositionPrompt(fixtures.emptyTarget);
    expect(prompt).toContain(
      'Target Role: Same as current role (no career progression planned)'
    );
    expect(prompt).toContain('continuing in their current role');
  });

  test('6. missing employee name uses default "the employee"', () => {
    const prompt = client.buildValuePropositionPrompt(fixtures.missingName);
    expectSharedRequirements(prompt, 'the employee', 'Acme Corp');
    expect(prompt).toContain('the employee will be upgraded to work as Staff Engineer');
  });

  test('7. missing company name uses default "the company"', () => {
    const prompt = client.buildValuePropositionPrompt(fixtures.missingCompany);
    expectSharedRequirements(prompt, 'Ada Lovelace', 'the company');
    expect(prompt).toContain('- Company: the company');
  });

  test('8. missing current role uses default "their current role"', () => {
    const prompt = client.buildValuePropositionPrompt(fixtures.missingCurrentRole);
    expect(prompt).toContain('- Current Role: their current role');
    expect(prompt).toContain('Target Role: Staff Engineer');
    expect(prompt).toContain('will be upgraded to work as Staff Engineer');
  });

  test('9. long employee, company, and role names appear in both branches content', () => {
    const info = fixtures.longNames;
    const prompt = client.buildValuePropositionPrompt(info);
    expectSharedRequirements(prompt, info.full_name, info.company_name);
    expect(prompt).toContain(info.current_role_in_company);
    expect(prompt).toContain(info.target_role_in_company);
    expect(prompt).toContain(
      `will be upgraded to work as ${info.target_role_in_company}`
    );
  });

  test('10. all four original default values', () => {
    const prompt = client.buildValuePropositionPrompt({});
    expect(prompt).toContain('value proposition statement for the employee');
    expect(prompt).toContain('- Company: the company');
    expect(prompt).toContain('- Current Role: their current role');
    expect(prompt).toContain(
      'Target Role: Same as current role (no career progression planned)'
    );
    expectSharedRequirements(prompt, 'the employee', 'the company');
  });

  test('11–18 covered via shared + branch assertions on progression fixture', () => {
    // Explicit checklist test for documentation parity with the phase brief.
    const info = fixtures.progression;
    const prompt = client.buildValuePropositionPrompt(info);

    // 11. three strategic openings
    expect(prompt).toContain(`${info.full_name} plays a key role in`);
    expect(prompt).toContain(
      `In their current position at ${info.company_name}, ${info.full_name} contributes to`
    );
    expect(prompt).toContain(
      `${info.full_name} supports the success of ${info.company_name} through`
    );

    // 12. tone requirements
    for (const word of [
      'professional',
      'encouraging',
      'clear',
      'motivating',
      'concise'
    ]) {
      expect(prompt.toLowerCase()).toContain(word);
    }
    expect(prompt.toLowerCase()).toContain('employee profile');

    // 13. branch-specific example (progression)
    expect(prompt).toContain(
      `${info.full_name} plays a key role in [strategic area] at ${info.company_name}. ${info.full_name} will be upgraded to work as ${info.target_role_in_company}, where they will bring [value/impact] to the organization.`
    );

    // 14. career progression instructions
    expect(prompt).toContain('will be upgraded to work as');
    expect(prompt).toContain('potential impact in the target role');

    // 15–16. Bio separation + future trajectory
    expect(prompt).toMatch(/GitHub/i);
    expect(prompt).toMatch(/LinkedIn/i);
    expect(prompt).toMatch(/future trajectory inside the company/i);

    // 17–18. length + plain text
    expect(prompt).toMatch(/2-3 sentences/);
    expect(prompt).toMatch(/150 words/);
    expect(prompt).toMatch(/Plain text/i);
    expect(prompt).toMatch(/no markdown/i);
    expect(prompt).toMatch(/no code blocks/i);
    expect(prompt).toMatch(/no bullet points/i);
  });

  test('no-progression branch-specific example format', () => {
    const info = fixtures.sameTarget;
    const prompt = client.buildValuePropositionPrompt(info);
    expect(prompt).toContain(
      `In their current position at ${info.company_name}, ${info.full_name} contributes to [strategic area] and brings [value/impact] to the organization.`
    );
  });
});
