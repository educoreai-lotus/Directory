/**
 * Requirement-level regression for buildBioPrompt (Candidate A+ static optimization).
 * Asserts business requirements and dynamic-section byte equality (not LLM output quality).
 * Isolation: config mocked; no network; no real API key required for prompt building.
 *
 * Frozen dynamic sections: __fixtures__/bioPrompt.dynamicSections.v1.json
 * Captured against the pre-Phase-11 (original) buildBioPrompt. Do not regenerate
 * to make an optimized implementation pass.
 */

jest.mock('../../config', () => ({
  openai: { apiKey: 'test-fake-openai-key-not-real' }
}));

const fs = require('fs');
const path = require('path');
const OpenAIAPIClient = require('../../infrastructure/OpenAIAPIClient');

const FROZEN_DYNAMIC = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '__fixtures__', 'bioPrompt.dynamicSections.v1.json'),
    'utf8'
  )
);

/** Extract LinkedIn/GitHub/merged data blocks between CONTEXT body and TASK. */
function extractDynamicDataSections(prompt) {
  const taskIdx = prompt.indexOf('\nTASK:\n');
  if (taskIdx < 0) {
    throw new Error('TASK section missing from bio prompt');
  }
  const contextHeader = 'CONTEXT:\n';
  const cIdx = prompt.indexOf(contextHeader);
  if (cIdx < 0) {
    throw new Error('CONTEXT section missing from bio prompt');
  }
  const afterHeader = cIdx + contextHeader.length;
  const firstNl = prompt.indexOf('\n', afterHeader);
  let start = firstNl + 1;
  if (prompt[start] === '\n') start += 1;
  return prompt.slice(start, taskIdx);
}

function expectBusinessRequirements(prompt, name, companyName) {
  expect(prompt).toContain(
    'You are a professional HR and career development AI assistant specializing in creating compelling, accurate professional bios for employee profiles.'
  );

  expect(prompt).toContain(name);
  expect(prompt).toContain(companyName);

  // TASK requirements (meaning preserved)
  expect(prompt).toMatch(/Synthesizes information from all available sources/i);
  expect(prompt).toMatch(/LinkedIn professional experience/);
  expect(prompt).toMatch(/GitHub technical expertise/);
  expect(prompt).toMatch(/CV PDF data/);
  expect(prompt).toMatch(/Manual form data/);
  expect(prompt).toMatch(/professional background/i);
  expect(prompt).toMatch(/technical skills/i);
  expect(prompt).toMatch(/past achievements/i);
  expect(prompt).toContain(`current role and responsibilities at ${companyName}`);
  expect(prompt).toMatch(/technical contributions/i);
  expect(prompt).toMatch(/professional accomplishments/i);

  // Length / tone / style / personalization
  expect(prompt).toMatch(/2-3 sentences/i);
  expect(prompt).toMatch(/maximum 150 words/i);
  expect(prompt.toLowerCase()).toMatch(/concise/);
  expect(prompt.toLowerCase()).toMatch(/general/);
  expect(prompt.toLowerCase()).toMatch(/professional/);
  expect(prompt.toLowerCase()).toMatch(/confident/);
  expect(prompt.toLowerCase()).toMatch(/engaging/);
  expect(prompt.toLowerCase()).toMatch(/active voice/);
  expect(prompt.toLowerCase()).toMatch(/avoid excessive detail/);
  expect(prompt.toLowerCase()).toMatch(/unique/);
  expect(prompt.toLowerCase()).toMatch(/personalized|personalization/);
  expect(prompt).toMatch(/basic profile info, headline/);
  expect(prompt).toMatch(/repositories, languages, contributions/);
  expect(prompt).toMatch(/key technologies or general expertise/);
  expect(prompt.toLowerCase()).toMatch(/github data/);
  expect(prompt.toLowerCase()).toMatch(/brief/);

  // Third person + examples present (pronoun values tested separately)
  expect(prompt).toMatch(/third person/i);
  expect(prompt).toContain(`${name} is a...`);
  expect(prompt).toMatch(/ has\.\.\./);
  expect(prompt).toMatch(/ specializes in\.\.\./);

  // Privacy prohibitions — negative polarity
  expect(prompt).toMatch(/Do NOT include personal contact information/i);
  expect(prompt).toMatch(/email addresses/i);
  expect(prompt).toMatch(/\bURLs\b/i);
  expect(prompt).toMatch(/social media handles/i);

  // Future-career CRITICAL — negative polarity
  expect(prompt).toMatch(/Do NOT mention[\s\S]*future goals/i);
  expect(prompt).toMatch(/target role/i);
  expect(prompt).toMatch(/growth steps/i);
  expect(prompt).toMatch(/company expects/i);
  expect(prompt).toMatch(/ONLY describe[\s\S]*existing professional background/i);
  expect(prompt).toMatch(/past experience/i);
  expect(prompt).toMatch(/technical expertise/i);
  expect(prompt).toMatch(/current responsibilities/i);
  expect(prompt).toMatch(/who they are/i);
  expect(prompt).toMatch(/not where they are going/i);

  // Format
  expect(prompt).toMatch(/Return ONLY the bio text/i);
  expect(prompt.toLowerCase()).toMatch(/no markdown/);
  expect(prompt.toLowerCase()).toMatch(/no code blocks/);
  expect(prompt.toLowerCase()).toMatch(/no explanations/);
  expect(prompt.toLowerCase()).toMatch(/no additional formatting/);

  // Bio vs VP separation: Bio must not instruct target-role upgrade path
  expect(prompt).not.toMatch(/will be upgraded to work as/i);
  expect(prompt).not.toMatch(/career progression planned/i);
  expect(prompt).not.toMatch(/future trajectory inside the company/i);
  expect(prompt).not.toMatch(/value proposition/i);

  expect(prompt).toContain(
    `Now generate a unique, professional bio specifically for ${name}:`
  );
}

describe('BioPrompt requirement regression', () => {
  let client;

  const employee = {
    full_name: 'Ada Lovelace',
    current_role_in_company: 'Engineer',
    target_role_in_company: 'Staff Engineer',
    company_name: 'Acme Corp'
  };

  const linkedin = {
    name: 'Ada Lovelace',
    given_name: 'Ada',
    family_name: 'Lovelace',
    email: 'ada@example.com',
    locale: 'en_US',
    headline: 'Mathematician and Analyst',
    summary: 'Pioneer of computing.',
    experience: [
      {
        title: 'Analyst',
        companyName: 'Analytical Engines Ltd',
        description: 'Developed algorithms for mechanical computation. '.repeat(10),
        startDate: '1842',
        endDate: '1852'
      }
    ],
    skills: ['Mathematics', 'Analysis']
  };

  const github = {
    name: 'Ada Lovelace',
    login: 'ada',
    bio: 'First programmer',
    company: 'Analytical Engines',
    location: 'London',
    blog: 'https://example.com',
    public_repos: 12,
    followers: 100,
    following: 10,
    languages: ['Python', 'Fortran'],
    repositories: Array.from({ length: 12 }, (_, i) => ({
      name: `repo-${i + 1}`,
      description:
        `Description for repo ${i + 1}` +
        (i === 10 ? ' UNIQUE_ELEVENTH_REPO' : ''),
      language: i % 2 ? 'Python' : 'JavaScript',
      stargazers_count: i,
      forks_count: i,
      html_url: `https://github.com/ada/repo-${i + 1}`,
      topics: ['ai', 'science']
    }))
  };

  const mergedAll = {
    work_experience: [
      ...linkedin.experience,
      {
        title: 'Researcher',
        companyName: 'Manual Co',
        description: 'Manual entry work',
        startDate: '1853'
      }
    ],
    skills: ['Mathematics', 'Analysis', 'Python', 'Fortran', 'Writing'],
    education: [{ degree: 'Tutored', institution: 'Private', year: '1830' }],
    languages: [],
    projects: github.repositories,
    volunteer: [],
    military: [],
    linkedin_profile: linkedin,
    github_profile: github
  };

  /** Phase 10 fixture categories + pronoun edge cases used for frozen dynamics. */
  const fixtures = {
    '1_linkedin_github': [
      linkedin,
      github,
      employee,
      {
        work_experience: [],
        skills: [],
        education: [],
        linkedin_profile: linkedin,
        github_profile: github
      }
    ],
    '2_linkedin_only': [
      linkedin,
      null,
      employee,
      {
        work_experience: linkedin.experience,
        skills: linkedin.skills,
        education: [],
        linkedin_profile: linkedin,
        github_profile: null
      }
    ],
    '3_github_only': [
      null,
      github,
      employee,
      {
        work_experience: [],
        skills: github.languages,
        education: [],
        projects: github.repositories,
        linkedin_profile: null,
        github_profile: github
      }
    ],
    '4_pdf_manual_only': [
      null,
      null,
      employee,
      {
        work_experience: [
          { title: 'Dev', companyName: 'PDF Co', description: 'From PDF' }
        ],
        skills: ['Java', 'SQL'],
        education: [{ degree: 'BSc', school: 'Uni' }],
        linkedin_profile: null,
        github_profile: null
      }
    ],
    '5_all_four': [linkedin, github, employee, mergedAll],
    '6_no_external': [null, null, employee, null],
    '7_empty_arrays': [
      {},
      { repositories: [] },
      employee,
      {
        work_experience: [],
        skills: [],
        education: [],
        linkedin_profile: {},
        github_profile: { repositories: [] }
      }
    ],
    '8_long_truncation': [
      {
        ...linkedin,
        experience: [
          {
            title: 'Analyst',
            companyName: 'Co',
            description: 'X'.repeat(500),
            startDate: '1842'
          }
        ]
      },
      github,
      employee,
      {
        work_experience: ['Y'.repeat(500)],
        skills: Array.from({ length: 30 }, (_, i) => `skill-${i}`),
        education: [
          { degree: 'A', school: 'S1' },
          { degree: 'B', school: 'S2' },
          { degree: 'C', school: 'S3' },
          { degree: 'D', school: 'S4' }
        ],
        linkedin_profile: linkedin,
        github_profile: github
      }
    ],
    '9_max_repos_skills': [
      linkedin,
      github,
      employee,
      { ...mergedAll, skills: Array.from({ length: 25 }, (_, i) => `sk-${i}`) }
    ],
    '10_duplicate_experience': [
      linkedin,
      null,
      employee,
      {
        work_experience: [...linkedin.experience],
        skills: [],
        education: [],
        linkedin_profile: linkedin,
        github_profile: null
      }
    ],
    '11_conflicting': [
      { ...linkedin, headline: 'LinkedIn Headline A', name: 'Ada L' },
      { ...github, bio: 'GitHub Bio B', name: 'A. Lovelace' },
      employee,
      {
        work_experience: [
          {
            title: 'Different Role',
            companyName: 'Other Co',
            description: 'Conflict'
          }
        ],
        skills: ['ConflictSkill'],
        education: [],
        linkedin_profile: linkedin,
        github_profile: github
      }
    ],
    '12_missing_employee': [linkedin, github, {}, mergedAll],
    '13_pronoun_she_pattern': [
      linkedin,
      null,
      {
        full_name: 'Maria Curie',
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_she_gender': [
      { given_name: 'Sam', gender: 'female' },
      null,
      {
        full_name: 'Sam Rivera',
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_she_pronouns': [
      { given_name: 'Sam', pronouns: ['she'] },
      null,
      {
        full_name: 'Sam Rivera',
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_he_gender': [
      { given_name: 'Sam', gender: 'male' },
      null,
      {
        full_name: 'Sam Rivera',
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_he_pronouns': [
      { given_name: 'Sam', pronouns: ['he'] },
      null,
      {
        full_name: 'Sam Rivera',
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_they_default': [
      { given_name: 'Sam' },
      null,
      {
        full_name: 'Sam Rivera',
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_female_pattern_beats_male_gender': [
      { given_name: 'Maria', gender: 'male' },
      null,
      {
        full_name: 'Maria Test',
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_missing_firstname': [
      null,
      null,
      {
        full_name: null,
        current_role_in_company: 'Engineer',
        company_name: 'Acme Corp'
      },
      null
    ],
    '13_pronoun_empty_employee_uses_given': [
      { given_name: 'Ada' },
      null,
      {},
      null
    ]
  };

  beforeEach(() => {
    client = new OpenAIAPIClient();
  });

  describe('A. Business requirements', () => {
    test('shared requirements on LinkedIn+GitHub fixture', () => {
      const prompt = client.buildBioPrompt(...fixtures['1_linkedin_github']);
      expectBusinessRequirements(prompt, 'Ada Lovelace', 'Acme Corp');
    });

    test('defaults when employee fields missing', () => {
      const prompt = client.buildBioPrompt(...fixtures['12_missing_employee']);
      expectBusinessRequirements(prompt, 'the employee', 'the company');
      expect(prompt).toContain('who currently works as their role at the company');
    });

    test('targetRole is not injected into the bio prompt body', () => {
      const prompt = client.buildBioPrompt(...fixtures['1_linkedin_github']);
      expect(prompt).not.toContain('Staff Engineer');
      expect(prompt).not.toMatch(/Target Role:/i);
    });
  });

  describe('B. Dynamic input behavior', () => {
    test('LinkedIn and GitHub together', () => {
      const prompt = client.buildBioPrompt(...fixtures['1_linkedin_github']);
      expect(prompt).toContain('LINKEDIN PROFILE DATA:');
      expect(prompt).toContain('GITHUB PROFILE DATA:');
      expect(prompt).toContain('ada@example.com');
      expect(prompt).toContain('Mathematician and Analyst');
      expect(prompt).toContain('repo-1');
      expect(prompt).not.toContain('WORK EXPERIENCE (from CV PDF or Manual Form):');
    });

    test('LinkedIn only', () => {
      const prompt = client.buildBioPrompt(...fixtures['2_linkedin_only']);
      expect(prompt).toContain('LINKEDIN PROFILE DATA:');
      expect(prompt).not.toContain('GITHUB PROFILE DATA:');
      expect(prompt).toContain('WORK EXPERIENCE (from CV PDF or Manual Form):');
      expect(prompt).toContain('SKILLS (from CV PDF or Manual Form):');
    });

    test('GitHub only', () => {
      const prompt = client.buildBioPrompt(...fixtures['3_github_only']);
      expect(prompt).not.toContain('LINKEDIN PROFILE DATA:');
      expect(prompt).toContain('GITHUB PROFILE DATA:');
      expect(prompt).toContain('SKILLS (from CV PDF or Manual Form):');
      expect(prompt).toContain('Python, Fortran');
    });

    test('PDF/manual merged data only', () => {
      const prompt = client.buildBioPrompt(...fixtures['4_pdf_manual_only']);
      expect(prompt).not.toContain('LINKEDIN PROFILE DATA:');
      expect(prompt).not.toContain('GITHUB PROFILE DATA:');
      expect(prompt).toContain('WORK EXPERIENCE (from CV PDF or Manual Form):');
      expect(prompt).toContain('Dev at PDF Co');
      expect(prompt).toContain('Java, SQL');
      expect(prompt).toContain('EDUCATION (from CV PDF or Manual Form):');
      expect(prompt).toContain('BSc');
    });

    test('all four sources', () => {
      const prompt = client.buildBioPrompt(...fixtures['5_all_four']);
      expect(prompt).toContain('LINKEDIN PROFILE DATA:');
      expect(prompt).toContain('GITHUB PROFILE DATA:');
      expect(prompt).toContain('WORK EXPERIENCE (from CV PDF or Manual Form):');
      expect(prompt).toContain('Manual Co');
      expect(prompt).toContain('EDUCATION (from CV PDF or Manual Form):');
    });

    test('no external profile data', () => {
      const prompt = client.buildBioPrompt(...fixtures['6_no_external']);
      expect(prompt).not.toContain('LINKEDIN PROFILE DATA:');
      expect(prompt).not.toContain('GITHUB PROFILE DATA:');
      expect(prompt).not.toContain('WORK EXPERIENCE (from CV PDF or Manual Form):');
      expect(extractDynamicDataSections(prompt)).toBe('');
    });

    test('empty objects vs absent sources still emit empty LinkedIn/GitHub headers', () => {
      const prompt = client.buildBioPrompt(...fixtures['7_empty_arrays']);
      // Truthy empty objects still open sections (original behavior)
      expect(prompt).toContain('LINKEDIN PROFILE DATA:');
      expect(prompt).toContain('GITHUB PROFILE DATA:');
      expect(prompt).not.toContain('Top Repositories');
    });

    test('position description truncated to 200; work string to 300; education limit 3; skills 20', () => {
      const prompt = client.buildBioPrompt(...fixtures['8_long_truncation']);
      expect(prompt).toContain(`Description: ${'X'.repeat(200)}`);
      expect(prompt).not.toContain(`Description: ${'X'.repeat(201)}`);
      expect(prompt).toContain(`- ${'Y'.repeat(300)}\n`);
      expect(prompt).not.toContain(`${'Y'.repeat(301)}`);
      expect(prompt).toContain('1. A');
      expect(prompt).toContain('3. C');
      expect(prompt).not.toContain('4. D');
      expect(prompt).toContain('skill-0');
      expect(prompt).toContain('skill-19');
      expect(prompt).not.toContain('skill-20');
    });

    test('repository descriptions remain untruncated; only first 10 repos; 11th unique text absent', () => {
      const longDesc = 'D'.repeat(400);
      const repos = Array.from({ length: 11 }, (_, i) => ({
        name: `r-${i + 1}`,
        description: i === 0 ? longDesc : `desc-${i + 1}`,
        language: 'Go',
        html_url: `https://example.com/${i + 1}`
      }));
      repos[10].description = 'UNIQUE_ELEVENTH_SHOULD_NOT_APPEAR';
      const prompt = client.buildBioPrompt(
        null,
        { repositories: repos },
        employee,
        null
      );
      expect(prompt).toContain(longDesc);
      expect(prompt).toContain('r-10');
      expect(prompt).not.toContain('r-11');
      expect(prompt).not.toContain('UNIQUE_ELEVENTH_SHOULD_NOT_APPEAR');
      expect(prompt).toContain('Total Repositories: 11');
    });

    test('LinkedIn experience duplicated in merged work appears twice', () => {
      const prompt = client.buildBioPrompt(...fixtures['10_duplicate_experience']);
      const matches = prompt.match(/Analyst at Analytical Engines Ltd/g) || [];
      expect(matches.length).toBe(2);
    });

    test('conflicting source information both preserved', () => {
      const prompt = client.buildBioPrompt(...fixtures['11_conflicting']);
      expect(prompt).toContain('LinkedIn Headline A');
      expect(prompt).toContain('GitHub Bio B');
      expect(prompt).toContain('Different Role at Other Co');
      expect(prompt).toContain('ConflictSkill');
    });

    test('languages appear in merged skills and GitHub repository primary languages', () => {
      const prompt = client.buildBioPrompt(...fixtures['3_github_only']);
      expect(prompt).toContain('- Python, Fortran');
      expect(prompt).toMatch(/Primary Language: Python/);
      expect(prompt).toMatch(/Primary Language: JavaScript/);
    });

    test('LinkedIn positions limit 5', () => {
      const positions = Array.from({ length: 7 }, (_, i) => ({
        title: `Pos${i + 1}`,
        companyName: `Co${i + 1}`
      }));
      const prompt = client.buildBioPrompt(
        { positions },
        null,
        employee,
        null
      );
      expect(prompt).toContain('Pos5 at Co5');
      expect(prompt).not.toContain('Pos6 at Co6');
      expect(prompt).toContain('Work Experience (7 position(s))');
    });

    test('all LinkedIn and GitHub profile fields when present', () => {
      const prompt = client.buildBioPrompt(...fixtures['1_linkedin_github']);
      for (const s of [
        'Full Name: Ada Lovelace',
        'First Name: Ada',
        'Last Name: Lovelace',
        'Email: ada@example.com',
        'Location: en_US',
        'Professional Headline: Mathematician and Analyst',
        'Professional Summary: Pioneer of computing.',
        'Username: ada',
        'Bio: First programmer',
        'Website: https://example.com',
        'Public Repositories: 12',
        'Followers: 100',
        'Following: 10',
        'Stars: 1',
        'Forks: 1',
        'Topics: ai, science'
      ]) {
        expect(prompt).toContain(s);
      }
    });
  });

  describe('C. Pronoun selection (existing heuristic)', () => {
    function pronounLine(prompt) {
      const m = prompt.match(
        /Write in third person using "([^"]+)" and "([^"]+)" as the pronoun/
      );
      expect(m).not.toBeNull();
      return { pronoun: m[1], possessive: m[2] };
    }

    test('default they/their for Sam (no female pattern, no gender)', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_they_default']);
      expect(pronounLine(prompt)).toEqual({ pronoun: 'they', possessive: 'their' });
    });

    test('female name-pattern selection (Maria)', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_she_pattern']);
      expect(pronounLine(prompt)).toEqual({ pronoun: 'she', possessive: 'her' });
    });

    test('explicit female gender metadata', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_she_gender']);
      expect(pronounLine(prompt)).toEqual({ pronoun: 'she', possessive: 'her' });
    });

    test('explicit she pronouns metadata', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_she_pronouns']);
      expect(pronounLine(prompt)).toEqual({ pronoun: 'she', possessive: 'her' });
    });

    test('explicit male gender metadata', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_he_gender']);
      expect(pronounLine(prompt)).toEqual({ pronoun: 'he', possessive: 'his' });
    });

    test('explicit he pronouns metadata', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_he_pronouns']);
      expect(pronounLine(prompt)).toEqual({ pronoun: 'he', possessive: 'his' });
    });

    test('female name pattern takes precedence over male gender (existing behavior)', () => {
      const prompt = client.buildBioPrompt(
        ...fixtures['13_pronoun_female_pattern_beats_male_gender']
      );
      expect(pronounLine(prompt)).toEqual({ pronoun: 'she', possessive: 'her' });
    });

    test('missing first name defaults to they/their', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_missing_firstname']);
      expect(pronounLine(prompt)).toEqual({ pronoun: 'they', possessive: 'their' });
      expect(prompt).toContain('the employee');
    });

    test('empty employee uses linkedin given_name for pattern (Ada → she)', () => {
      const prompt = client.buildBioPrompt(
        ...fixtures['13_pronoun_empty_employee_uses_given']
      );
      expect(pronounLine(prompt)).toEqual({ pronoun: 'she', possessive: 'her' });
    });

    test('three original pronoun examples remain', () => {
      const prompt = client.buildBioPrompt(...fixtures['13_pronoun_they_default']);
      expect(prompt).toContain('"Sam Rivera is a..."');
      expect(prompt).toContain('"They has..."');
      expect(prompt).toContain('"They specializes in..."');
    });
  });

  describe('D. Dynamic data equivalence (frozen pre-Phase-11 snapshots)', () => {
    test.each(Object.keys(fixtures))(
      'fixture %s dynamic sections byte-identical to frozen original',
      (key) => {
        expect(FROZEN_DYNAMIC).toHaveProperty(key);
        const prompt = client.buildBioPrompt(...fixtures[key]);
        const dyn = extractDynamicDataSections(prompt);
        expect(dyn).toBe(FROZEN_DYNAMIC[key]);
      }
    );
  });
});
