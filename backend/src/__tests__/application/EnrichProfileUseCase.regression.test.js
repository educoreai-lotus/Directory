/**
 * Profile Enrichment regression tests — sequential baseline (current implementation).
 * Isolation: all repositories, OpenAI client, MergeRawDataUseCase, and MicroserviceClient
 * are Jest-mocked before requiring EnrichProfileUseCase. No real DB Pool, no network, no OpenAI.
 */

jest.mock('../../infrastructure/EmployeeRepository');
jest.mock('../../infrastructure/CompanyRepository');
jest.mock('../../infrastructure/EmployeeProfileApprovalRepository');
jest.mock('../../infrastructure/OpenAIAPIClient');
jest.mock('../../infrastructure/MicroserviceClient');
jest.mock('../../application/MergeRawDataUseCase');

const EnrichProfileUseCase = require('../../application/EnrichProfileUseCase');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('EnrichProfileUseCase regression (sequential implementation)', () => {
  const employeeId = '11111111-1111-1111-1111-111111111111';
  const companyId = '22222222-2222-2222-2222-222222222222';

  const fullName = 'Ada Lovelace';
  const currentRole = 'Engineer';
  const targetRole = 'Staff Engineer';
  const companyName = 'Acme Corp';

  const expectedBioFallback = `${fullName} is ${currentRole} at ${companyName}.`;
  const expectedVpFallback = `${fullName} contributes to ${companyName} in their role as ${currentRole}.`;

  const sampleRepos = [
    { name: 'repo-one', url: 'https://github.com/acme/repo-one' },
    { name: 'repo-two', html_url: 'https://github.com/acme/repo-two' }
  ];

  const sampleSummaries = [
    {
      repository_name: 'repo-one',
      repository_url: 'https://github.com/acme/repo-one',
      summary: 'First project summary.'
    }
  ];

  const generatedBio = 'Ada Lovelace is a skilled engineer specializing in computation.';
  const generatedVp =
    'Ada Lovelace plays a key role at Acme Corp and will be upgraded to work as Staff Engineer.';

  let useCase;
  let baseEmployee;
  let updatedEmployee;
  let approvalRequest;

  beforeEach(() => {
    jest.clearAllMocks();

    baseEmployee = {
      id: employeeId,
      employee_id: 'EMP-001',
      email: 'ada@example.com',
      company_id: companyId,
      full_name: fullName,
      current_role_in_company: currentRole,
      target_role_in_company: targetRole,
      enrichment_completed: false,
      linkedin_data: null,
      github_data: null
    };

    updatedEmployee = {
      id: employeeId,
      employee_id: 'EMP-001',
      bio: generatedBio,
      enrichment_completed: true,
      enrichment_completed_at: '2026-01-01T00:00:00.000Z',
      profile_status: 'enriched'
    };

    approvalRequest = {
      id: 'approval-1',
      employee_id: employeeId,
      company_id: companyId,
      status: 'pending',
      requested_at: '2026-01-01T00:00:01.000Z'
    };

    useCase = new EnrichProfileUseCase();

    useCase.employeeRepository.findById = jest.fn().mockResolvedValue(baseEmployee);
    useCase.employeeRepository.updateEnrichment = jest.fn().mockResolvedValue(updatedEmployee);
    useCase.companyRepository.findById = jest.fn().mockResolvedValue({
      id: companyId,
      company_name: companyName
    });
    useCase.approvalRepository.createApprovalRequest = jest
      .fn()
      .mockResolvedValue(approvalRequest);

    useCase.openAIClient.generateBio = jest.fn().mockResolvedValue(generatedBio);
    useCase.openAIClient.generateProjectSummaries = jest
      .fn()
      .mockResolvedValue(sampleSummaries);
    useCase.openAIClient.generateValueProposition = jest.fn().mockResolvedValue(generatedVp);

    useCase.mergeRawDataUseCase.execute = jest.fn().mockResolvedValue({
      work_experience: [],
      skills: [],
      education: [],
      languages: [],
      projects: [],
      volunteer: [],
      military: [],
      linkedin_profile: { given_name: 'Ada' },
      github_profile: {
        login: 'ada',
        repositories: sampleRepos
      }
    });
  });

  function expectedEmployeeBasicInfo() {
    return {
      full_name: fullName,
      current_role_in_company: currentRole,
      target_role_in_company: targetRole,
      company_name: companyName
    };
  }

  // ---------------------------------------------------------------------------
  // A. Successful enrichment
  // ---------------------------------------------------------------------------
  describe('A. Successful enrichment', () => {
    test('all AI succeed: calls, persistence, approval order, response shape', async () => {
      const result = await useCase.enrichProfile(employeeId);

      expect(useCase.openAIClient.generateBio).toHaveBeenCalledTimes(1);
      expect(useCase.openAIClient.generateProjectSummaries).toHaveBeenCalledTimes(1);
      expect(useCase.openAIClient.generateValueProposition).toHaveBeenCalledTimes(1);

      const mergeResult = await useCase.mergeRawDataUseCase.execute.mock.results[0].value;
      expect(useCase.openAIClient.generateBio).toHaveBeenCalledWith(
        mergeResult.linkedin_profile,
        mergeResult.github_profile,
        expectedEmployeeBasicInfo(),
        mergeResult
      );
      expect(useCase.openAIClient.generateProjectSummaries).toHaveBeenCalledWith(sampleRepos);
      expect(useCase.openAIClient.generateValueProposition).toHaveBeenCalledWith(
        expectedEmployeeBasicInfo()
      );

      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledTimes(1);
      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledWith(
        employeeId,
        generatedBio,
        sampleSummaries,
        generatedVp,
        true
      );

      expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledTimes(1);
      expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledWith({
        employee_id: employeeId,
        company_id: companyId,
        enriched_at: expect.any(Date)
      });

      const persistOrder = useCase.employeeRepository.updateEnrichment.mock.invocationCallOrder[0];
      const approvalOrder =
        useCase.approvalRepository.createApprovalRequest.mock.invocationCallOrder[0];
      expect(approvalOrder).toBeGreaterThan(persistOrder);

      expect(result).toEqual({
        success: true,
        employee: {
          id: updatedEmployee.id,
          employee_id: updatedEmployee.employee_id,
          bio: updatedEmployee.bio,
          enrichment_completed: updatedEmployee.enrichment_completed,
          enrichment_completed_at: updatedEmployee.enrichment_completed_at,
          profile_status: updatedEmployee.profile_status,
          project_summaries_count: sampleSummaries.length
        },
        approval_request: {
          id: approvalRequest.id,
          status: approvalRequest.status,
          requested_at: approvalRequest.requested_at
        }
      });
    });
  });

  // ---------------------------------------------------------------------------
  // B. No GitHub repositories
  // ---------------------------------------------------------------------------
  describe('B. No GitHub repositories', () => {
    test('skips generateProjectSummaries and persists empty array', async () => {
      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [],
        skills: [],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: { given_name: 'Ada' },
        github_profile: { login: 'ada', repositories: [] }
      });

      const result = await useCase.enrichProfile(employeeId);

      expect(useCase.openAIClient.generateBio).toHaveBeenCalledTimes(1);
      expect(useCase.openAIClient.generateValueProposition).toHaveBeenCalledTimes(1);
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();

      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledWith(
        employeeId,
        generatedBio,
        [],
        generatedVp,
        true
      );
      expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledTimes(1);
      expect(result.employee.project_summaries_count).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // C + D. Eight AI success/failure combinations + exact fallbacks
  // ---------------------------------------------------------------------------
  describe('C/D. Eight AI success/failure combinations with repos', () => {
    const cases = [
      { bioOk: true, projectsOk: true, vpOk: true },
      { bioOk: true, projectsOk: true, vpOk: false },
      { bioOk: true, projectsOk: false, vpOk: true },
      { bioOk: true, projectsOk: false, vpOk: false },
      { bioOk: false, projectsOk: true, vpOk: true },
      { bioOk: false, projectsOk: true, vpOk: false },
      { bioOk: false, projectsOk: false, vpOk: true },
      { bioOk: false, projectsOk: false, vpOk: false }
    ];

    test.each(cases)(
      'bioOk=$bioOk projectsOk=$projectsOk vpOk=$vpOk',
      async ({ bioOk, projectsOk, vpOk }) => {
        useCase.openAIClient.generateBio = bioOk
          ? jest.fn().mockResolvedValue(generatedBio)
          : jest.fn().mockRejectedValue(new Error('bio failed'));
        useCase.openAIClient.generateProjectSummaries = projectsOk
          ? jest.fn().mockResolvedValue(sampleSummaries)
          : jest.fn().mockRejectedValue(new Error('projects failed'));
        useCase.openAIClient.generateValueProposition = vpOk
          ? jest.fn().mockResolvedValue(generatedVp)
          : jest.fn().mockRejectedValue(new Error('vp failed'));

        updatedEmployee = {
          ...updatedEmployee,
          bio: bioOk ? generatedBio : expectedBioFallback
        };
        useCase.employeeRepository.updateEnrichment.mockResolvedValue(updatedEmployee);

        const result = await useCase.enrichProfile(employeeId);

        expect(useCase.openAIClient.generateBio).toHaveBeenCalledTimes(1);
        expect(useCase.openAIClient.generateProjectSummaries).toHaveBeenCalledTimes(1);
        expect(useCase.openAIClient.generateValueProposition).toHaveBeenCalledTimes(1);

        const expectedBio = bioOk ? generatedBio : expectedBioFallback;
        const expectedProjects = projectsOk ? sampleSummaries : [];
        const expectedVp = vpOk ? generatedVp : expectedVpFallback;

        expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledWith(
          employeeId,
          expectedBio,
          expectedProjects,
          expectedVp,
          true
        );
        expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledTimes(1);
        expect(result.success).toBe(true);
        expect(result.employee.project_summaries_count).toBe(expectedProjects.length);
      }
    );
  });

  // ---------------------------------------------------------------------------
  // E. Employee and persistence failures
  // ---------------------------------------------------------------------------
  describe('E. Employee and persistence failures', () => {
    test('employee not found: throws and makes no AI or approval calls', async () => {
      useCase.employeeRepository.findById.mockResolvedValue(null);

      await expect(useCase.enrichProfile(employeeId)).rejects.toThrow('Employee not found');

      expect(useCase.openAIClient.generateBio).not.toHaveBeenCalled();
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
      expect(useCase.openAIClient.generateValueProposition).not.toHaveBeenCalled();
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();
      expect(useCase.approvalRepository.createApprovalRequest).not.toHaveBeenCalled();
    });

    test('already enriched: throws and makes no AI or approval calls', async () => {
      useCase.employeeRepository.findById.mockResolvedValue({
        ...baseEmployee,
        enrichment_completed: true
      });

      await expect(useCase.enrichProfile(employeeId)).rejects.toThrow(
        'Profile has already been enriched. This is a one-time process.'
      );

      expect(useCase.mergeRawDataUseCase.execute).not.toHaveBeenCalled();
      expect(useCase.openAIClient.generateBio).not.toHaveBeenCalled();
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();
      expect(useCase.approvalRepository.createApprovalRequest).not.toHaveBeenCalled();
    });

    test('database update rejects: no approval call', async () => {
      useCase.employeeRepository.updateEnrichment.mockRejectedValue(new Error('db write failed'));

      await expect(useCase.enrichProfile(employeeId)).rejects.toThrow('db write failed');

      expect(useCase.openAIClient.generateBio).toHaveBeenCalled();
      expect(useCase.openAIClient.generateValueProposition).toHaveBeenCalled();
      expect(useCase.approvalRepository.createApprovalRequest).not.toHaveBeenCalled();
    });

    test('approval creation rejects after successful persistence', async () => {
      useCase.approvalRepository.createApprovalRequest.mockRejectedValue(
        new Error('approval failed')
      );

      await expect(useCase.enrichProfile(employeeId)).rejects.toThrow('approval failed');

      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledTimes(1);
      expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledTimes(1);
    });
  });

  // ---------------------------------------------------------------------------
  // F. Data preparation edge cases (characterize current behavior)
  // ---------------------------------------------------------------------------
  describe('F. Data preparation edge cases', () => {
    test('missing GitHub data in merge: empty repos path, no project AI call', async () => {
      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [{ title: 'Dev' }],
        skills: ['math'],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: { given_name: 'Ada' },
        github_profile: null
      });

      await useCase.enrichProfile(employeeId);

      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledWith(
        employeeId,
        generatedBio,
        [],
        generatedVp,
        true
      );
    });

    test('empty repositories array: generateProjectSummaries never called', async () => {
      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [],
        skills: [],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: null,
        github_profile: { repositories: [] }
      });

      await useCase.enrichProfile(employeeId);
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
    });

    test('missing repositories property: treated as empty, no project AI call', async () => {
      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [],
        skills: [],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: null,
        github_profile: { login: 'ada' }
      });

      await useCase.enrichProfile(employeeId);
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
    });

    test('repositories without numeric length (plain object): no project AI call', async () => {
      // Current code: const repositories = githubData?.repositories || [];
      // A truthy non-array object is used as-is; length is undefined → length > 0 is false.
      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [],
        skills: [],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: null,
        github_profile: { repositories: { name: 'not-an-array' } }
      });

      await useCase.enrichProfile(employeeId);
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
    });

    test('missing LinkedIn data: bio still called with null linkedin profile from merge', async () => {
      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [],
        skills: [],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: null,
        github_profile: { repositories: sampleRepos }
      });

      await useCase.enrichProfile(employeeId);

      expect(useCase.openAIClient.generateBio).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ repositories: sampleRepos }),
        expectedEmployeeBasicInfo(),
        expect.any(Object)
      );
    });

    test('empty merged shell (merge returns null): proceeds with empty linkedin/github objects', async () => {
      // mergeRawDataBeforeEnrichment returns null → enrichProfile replaces with empty shell.
      // Because mergedData becomes truthy, OAuth fallback block (if (!mergedData)) is skipped.
      useCase.mergeRawDataUseCase.execute.mockResolvedValue(null);

      await useCase.enrichProfile(employeeId);

      expect(useCase.openAIClient.generateBio).toHaveBeenCalledTimes(1);
      const bioArgs = useCase.openAIClient.generateBio.mock.calls[0];
      expect(bioArgs[0]).toEqual({});
      expect(bioArgs[1]).toEqual({});
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledWith(
        employeeId,
        generatedBio,
        [],
        generatedVp,
        true
      );
    });

    test('merge throws from mergeRawDataBeforeEnrichment: OAuth github_data used for projects', async () => {
      // Outer try/catch around merge: only runs OAuth fallback when mergedData remains null.
      // That requires mergeRawDataBeforeEnrichment itself to reject (not merely return null).
      useCase.mergeRawDataBeforeEnrichment = jest
        .fn()
        .mockRejectedValue(new Error('merge exploded'));

      useCase.employeeRepository.findById.mockResolvedValue({
        ...baseEmployee,
        linkedin_data: { given_name: 'Ada', headline: 'Mathematician' },
        github_data: { login: 'ada', repositories: sampleRepos }
      });

      await useCase.enrichProfile(employeeId);

      expect(useCase.openAIClient.generateBio).toHaveBeenCalledWith(
        expect.objectContaining({ given_name: 'Ada' }),
        expect.objectContaining({ repositories: sampleRepos }),
        expectedEmployeeBasicInfo(),
        null
      );
      expect(useCase.openAIClient.generateProjectSummaries).toHaveBeenCalledWith(sampleRepos);
    });
  });

  // ---------------------------------------------------------------------------
  // G. Concurrent orchestration (Promise.all) — replaces sequential baseline
  // ---------------------------------------------------------------------------
  describe('G. Concurrent orchestration', () => {
    test('with repositories: all three AI calls start before any resolves; persist after all settle', async () => {
      const bioDef = deferred();
      const projectsDef = deferred();
      const vpDef = deferred();
      const events = [];

      useCase.openAIClient.generateBio.mockImplementation(() => {
        events.push('bio-start');
        return bioDef.promise.then((value) => {
          events.push('bio-settled');
          return value;
        });
      });
      useCase.openAIClient.generateProjectSummaries.mockImplementation(() => {
        events.push('projects-start');
        return projectsDef.promise.then((value) => {
          events.push('projects-settled');
          return value;
        });
      });
      useCase.openAIClient.generateValueProposition.mockImplementation(() => {
        events.push('vp-start');
        return vpDef.promise.then((value) => {
          events.push('vp-settled');
          return value;
        });
      });
      useCase.employeeRepository.updateEnrichment.mockImplementation(async () => {
        events.push('persist-start');
        return updatedEmployee;
      });
      useCase.approvalRepository.createApprovalRequest.mockImplementation(async () => {
        events.push('approval-start');
        return approvalRequest;
      });

      const enrichPromise = useCase.enrichProfile(employeeId);
      await flushMicrotasks();

      expect(events).toEqual(
        expect.arrayContaining(['bio-start', 'projects-start', 'vp-start'])
      );
      expect(events.filter((e) => e.endsWith('-start')).slice(0, 3).sort()).toEqual([
        'bio-start',
        'projects-start',
        'vp-start'
      ]);
      expect(events).not.toContain('bio-settled');
      expect(events).not.toContain('projects-settled');
      expect(events).not.toContain('vp-settled');
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();
      expect(useCase.approvalRepository.createApprovalRequest).not.toHaveBeenCalled();

      // Resolve only bio — persistence must still wait for projects and VP
      bioDef.resolve(generatedBio);
      await flushMicrotasks();
      expect(events).toContain('bio-settled');
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();

      // Resolve projects — still waiting on VP
      projectsDef.resolve(sampleSummaries);
      await flushMicrotasks();
      expect(events).toContain('projects-settled');
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();

      vpDef.resolve(generatedVp);
      await flushMicrotasks();
      await enrichPromise;

      expect(events).toEqual(
        expect.arrayContaining([
          'bio-start',
          'projects-start',
          'vp-start',
          'bio-settled',
          'projects-settled',
          'vp-settled',
          'persist-start',
          'approval-start'
        ])
      );
      const persistIdx = events.indexOf('persist-start');
      const approvalIdx = events.indexOf('approval-start');
      expect(persistIdx).toBeGreaterThan(events.indexOf('bio-settled'));
      expect(persistIdx).toBeGreaterThan(events.indexOf('projects-settled'));
      expect(persistIdx).toBeGreaterThan(events.indexOf('vp-settled'));
      expect(approvalIdx).toBeGreaterThan(persistIdx);
      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledTimes(1);
      expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledTimes(1);
      expect(useCase.openAIClient.generateBio).toHaveBeenCalledTimes(1);
      expect(useCase.openAIClient.generateProjectSummaries).toHaveBeenCalledTimes(1);
      expect(useCase.openAIClient.generateValueProposition).toHaveBeenCalledTimes(1);
    });

    test('without repositories: bio and VP start concurrently; projects never called', async () => {
      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [],
        skills: [],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: { given_name: 'Ada' },
        github_profile: { repositories: [] }
      });

      const bioDef = deferred();
      const vpDef = deferred();
      const events = [];

      useCase.openAIClient.generateBio.mockImplementation(() => {
        events.push('bio-start');
        return bioDef.promise.then((value) => {
          events.push('bio-settled');
          return value;
        });
      });
      useCase.openAIClient.generateValueProposition.mockImplementation(() => {
        events.push('vp-start');
        return vpDef.promise.then((value) => {
          events.push('vp-settled');
          return value;
        });
      });
      useCase.employeeRepository.updateEnrichment.mockImplementation(async () => {
        events.push('persist-start');
        return { ...updatedEmployee, bio: generatedBio };
      });
      useCase.approvalRepository.createApprovalRequest.mockImplementation(async () => {
        events.push('approval-start');
        return approvalRequest;
      });

      const enrichPromise = useCase.enrichProfile(employeeId);
      await flushMicrotasks();

      expect(events).toEqual(expect.arrayContaining(['bio-start', 'vp-start']));
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();

      bioDef.resolve(generatedBio);
      await flushMicrotasks();
      expect(events).toContain('bio-settled');
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();

      vpDef.resolve(generatedVp);
      await flushMicrotasks();
      await enrichPromise;

      expect(events).toEqual(
        expect.arrayContaining([
          'bio-start',
          'vp-start',
          'bio-settled',
          'vp-settled',
          'persist-start',
          'approval-start'
        ])
      );
      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledTimes(1);
      expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledTimes(1);
    });

    test('mock concurrent timing: completes after max(100,150,80)=150ms simulated AI (fake timers)', async () => {
      jest.useFakeTimers();

      const BIO_MS = 100;
      const PROJECTS_MS = 150;
      const VP_MS = 80;
      const sequentialBaselineMs = BIO_MS + PROJECTS_MS + VP_MS; // 330
      const concurrentBaselineMs = Math.max(BIO_MS, PROJECTS_MS, VP_MS); // 150

      useCase.openAIClient.generateBio.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(generatedBio), BIO_MS);
          })
      );
      useCase.openAIClient.generateProjectSummaries.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(sampleSummaries), PROJECTS_MS);
          })
      );
      useCase.openAIClient.generateValueProposition.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(generatedVp), VP_MS);
          })
      );

      const enrichPromise = useCase.enrichProfile(employeeId);

      // After only the previous sequential sum's first slice (100ms), not all AI settled → no persist yet
      await jest.advanceTimersByTimeAsync(BIO_MS);
      await flushMicrotasks();
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();

      // At concurrent max (150ms) all simulated AI complete
      await jest.advanceTimersByTimeAsync(PROJECTS_MS - BIO_MS);
      await enrichPromise;

      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledTimes(1);
      expect(useCase.approvalRepository.createApprovalRequest).toHaveBeenCalledTimes(1);

      expect(sequentialBaselineMs).toBe(330);
      expect(concurrentBaselineMs).toBe(150);

      jest.useRealTimers();
    });

    test('mock concurrent timing without repositories: completes after max(100,80)=100ms', async () => {
      jest.useFakeTimers();

      useCase.mergeRawDataUseCase.execute.mockResolvedValue({
        work_experience: [],
        skills: [],
        education: [],
        languages: [],
        projects: [],
        volunteer: [],
        military: [],
        linkedin_profile: { given_name: 'Ada' },
        github_profile: { repositories: [] }
      });

      const BIO_MS = 100;
      const VP_MS = 80;

      useCase.openAIClient.generateBio.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(generatedBio), BIO_MS);
          })
      );
      useCase.openAIClient.generateValueProposition.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(generatedVp), VP_MS);
          })
      );

      const enrichPromise = useCase.enrichProfile(employeeId);

      await jest.advanceTimersByTimeAsync(VP_MS);
      await flushMicrotasks();
      expect(useCase.employeeRepository.updateEnrichment).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(BIO_MS - VP_MS);
      await enrichPromise;

      expect(useCase.openAIClient.generateProjectSummaries).not.toHaveBeenCalled();
      expect(useCase.employeeRepository.updateEnrichment).toHaveBeenCalledTimes(1);
      expect(Math.max(BIO_MS, VP_MS)).toBe(100);

      jest.useRealTimers();
    });
  });
});

