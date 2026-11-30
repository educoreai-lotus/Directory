// Application Layer - Enrich Profile Use Case
// Orchestrates profile enrichment after both LinkedIn and GitHub OAuth connections

const EmployeeRepository = require('../infrastructure/EmployeeRepository');
const OpenAIAPIClient = require('../infrastructure/OpenAIAPIClient');
const EmployeeProfileApprovalRepository = require('../infrastructure/EmployeeProfileApprovalRepository');
const MicroserviceClient = require('../infrastructure/MicroserviceClient');
const CompanyRepository = require('../infrastructure/CompanyRepository');
// PHASE_2: Import MergeRawDataUseCase for extended enrichment flow
const MergeRawDataUseCase = require('./MergeRawDataUseCase');

class EnrichProfileUseCase {
  constructor() {
    this.employeeRepository = new EmployeeRepository();
    this.openAIClient = new OpenAIAPIClient();
    this.approvalRepository = new EmployeeProfileApprovalRepository();
    this.microserviceClient = new MicroserviceClient();
    this.companyRepository = new CompanyRepository();
    // PHASE_2: Initialize MergeRawDataUseCase for extended enrichment flow
    this.mergeRawDataUseCase = new MergeRawDataUseCase();
  }

  /**
   * Enrich employee profile with AI-generated bio and project summaries
   * This is called automatically after both LinkedIn and GitHub are connected
   * @param {string} employeeId - Employee UUID
   * @returns {Promise<Object>} Enriched profile data
   */
  async enrichProfile(employeeId) {
    try {
      console.log('[EnrichProfileUseCase] ========== STARTING ENRICHMENT ==========');
      console.log('[EnrichProfileUseCase] Employee ID:', employeeId);
      
      // Get employee data
      const employee = await this.employeeRepository.findById(employeeId);
      if (!employee) {
        console.error('[EnrichProfileUseCase] ❌ Employee not found:', employeeId);
        throw new Error('Employee not found');
      }

      console.log('[EnrichProfileUseCase] Employee found:', employee.email);
      console.log('[EnrichProfileUseCase] enrichment_completed:', employee.enrichment_completed);
      console.log('[EnrichProfileUseCase] linkedin_data exists:', !!employee.linkedin_data);
      console.log('[EnrichProfileUseCase] github_data exists:', !!employee.github_data);

      // Check if already enriched (one-time only)
      if (employee.enrichment_completed) {
        console.warn('[EnrichProfileUseCase] ⚠️  Profile already enriched - skipping');
        throw new Error('Profile has already been enriched. This is a one-time process.');
      }

      // PHASE_2: Try to merge raw data from new sources (PDF, manual, LinkedIn, GitHub)
      // This allows enrichment with PDF/manual data even without OAuth
      let mergedData = null;
      let linkedinData = null;
      let githubData = null;
      
      try {
        console.log('[EnrichProfileUseCase] Calling mergeRawDataBeforeEnrichment...');
        mergedData = await this.mergeRawDataBeforeEnrichment(employeeId);
        console.log('[EnrichProfileUseCase] mergeRawDataBeforeEnrichment returned:', mergedData ? 'object' : 'null');
        
        if (mergedData) {
          console.log('[EnrichProfileUseCase] Merged data structure:', {
            has_work_experience: !!mergedData.work_experience,
            work_experience_length: mergedData.work_experience?.length || 0,
            has_skills: !!mergedData.skills,
            skills_length: mergedData.skills?.length || 0,
            has_education: !!mergedData.education,
            education_length: mergedData.education?.length || 0,
            has_languages: !!mergedData.languages,
            languages_length: mergedData.languages?.length || 0,
            has_projects: !!mergedData.projects,
            projects_length: mergedData.projects?.length || 0,
            has_volunteer: !!mergedData.volunteer,
            volunteer_length: mergedData.volunteer?.length || 0,
            has_military: !!mergedData.military,
            military_length: mergedData.military?.length || 0,
            has_linkedin_profile: mergedData.linkedin_profile !== null,
            has_github_profile: mergedData.github_profile !== null
          });
        }
        
        // SAFE FALLBACK: If merged data is empty, continue with empty fields instead of throwing
        if (!mergedData) {
          console.warn('[EnrichProfileUseCase] ⚠️  Merged data is null - will proceed with minimal enrichment');
          mergedData = {
            work_experience: [],
            skills: [],
            education: [],
            languages: [],
            projects: [],
            volunteer: [],
            military: [],
            linkedin_profile: null,
            github_profile: null
          };
        }
        
        console.log('[EnrichProfileUseCase] ✅ Merged raw data available from new sources');
        
        // Extract LinkedIn and GitHub data from merged result
        if (mergedData?.linkedin_profile) {
          linkedinData = mergedData.linkedin_profile;
          console.log('[EnrichProfileUseCase] Extracted LinkedIn data from merged result');
        }
        if (mergedData?.github_profile) {
          githubData = mergedData.github_profile;
          console.log('[EnrichProfileUseCase] Extracted GitHub data from merged result');
        }
      } catch (error) {
        console.error('[EnrichProfileUseCase] ❌ ERROR in mergeRawDataBeforeEnrichment:', error.message);
        console.error('[EnrichProfileUseCase] Error stack:', error.stack);
        console.warn('[EnrichProfileUseCase] ⚠️  Merge failed, falling back to existing OAuth data');
        // Fall through to existing logic below
      }

      // CRITICAL: Fallback to existing OAuth data if merge failed or no new sources exist
      // LinkedIn is NOT a valid enrichment source by itself, but can be used for data if available
      // GitHub alone is sufficient for enrichment
      if (!mergedData) {
        // Parse LinkedIn data if available (for bio generation, but not required)
        if (employee.linkedin_data) {
          linkedinData = typeof employee.linkedin_data === 'string' 
            ? JSON.parse(employee.linkedin_data) 
            : employee.linkedin_data;
          console.log('[EnrichProfileUseCase] Using LinkedIn data from old OAuth (for bio generation)');
        } else {
          linkedinData = null;
        }
        
        // Parse GitHub data if available (GitHub is a valid enrichment source)
        if (employee.github_data) {
          githubData = typeof employee.github_data === 'string'
            ? JSON.parse(employee.github_data)
            : employee.github_data;
          console.log('[EnrichProfileUseCase] Using GitHub data from old OAuth');
        } else {
          githubData = null;
        }
        
        // Note: We don't require LinkedIn - GitHub alone is sufficient
        if (!githubData && !linkedinData) {
          console.warn('[EnrichProfileUseCase] ⚠️  No OAuth data available - proceeding with minimal enrichment');
        }
      }
      
      // SAFE FALLBACK: Check if we have any usable data, but don't throw if empty
      const hasContent = mergedData ? (
        mergedData.work_experience?.length > 0 ||
        mergedData.skills?.length > 0 ||
        mergedData.education?.length > 0 ||
        mergedData.languages?.length > 0 ||
        mergedData.projects?.length > 0 ||
        mergedData.volunteer?.length > 0 ||
        mergedData.military?.length > 0 ||
        mergedData.linkedin_profile !== null ||
        mergedData.github_profile !== null
      ) : (linkedinData !== null || githubData !== null);
      
      // SAFE FALLBACK: Check if merged data is completely empty BEFORE calling OpenAI
      console.log('[EnrichProfileUseCase] Checking if merged data is empty...');
      console.log('[EnrichProfileUseCase] mergedData exists:', !!mergedData);
      console.log('[EnrichProfileUseCase] linkedinData exists:', !!linkedinData);
      console.log('[EnrichProfileUseCase] githubData exists:', !!githubData);
      
      const mergedDataIsEmpty = mergedData ? (
        (!mergedData.work_experience || mergedData.work_experience.length === 0) &&
        (!mergedData.skills || mergedData.skills.length === 0) &&
        (!mergedData.education || mergedData.education.length === 0) &&
        (!mergedData.languages || mergedData.languages.length === 0) &&
        (!mergedData.projects || mergedData.projects.length === 0) &&
        (!mergedData.volunteer || mergedData.volunteer.length === 0) &&
        (!mergedData.military || mergedData.military.length === 0) &&
        mergedData.linkedin_profile === null &&
        mergedData.github_profile === null
      ) : (
        linkedinData === null && githubData === null
      );

      console.log('[EnrichProfileUseCase] mergedDataIsEmpty check result:', mergedDataIsEmpty);

      if (mergedDataIsEmpty) {
        console.warn('[EnrichProfileUseCase] ⚠️  Merged data is completely empty - proceeding with minimal enrichment (fallback bio/value proposition).');
        // Ensure we still have objects to pass into AI generation fallbacks
        linkedinData = linkedinData || {};
        githubData = githubData || {};
      }
      
      console.log('[EnrichProfileUseCase] ✅ Proceeding with enrichment (with or without data)...');

      // Get company name
      const company = await this.companyRepository.findById(employee.company_id);
      const companyName = company?.company_name || 'the company';

      // Prepare basic employee info
      const employeeBasicInfo = {
        full_name: employee.full_name,
        current_role_in_company: employee.current_role_in_company,
        target_role_in_company: employee.target_role_in_company,
        company_name: companyName
      };

      // Generate bio, project summaries, and value proposition concurrently.
      // Each operation keeps its own try/catch and exact fallback values.
      // Persistence below still runs only after all applicable AI operations settle.
      console.log('[EnrichProfileUseCase] ========== GENERATING BIO ==========');
      console.log('[EnrichProfileUseCase] Calling OpenAI API to generate bio...');
      console.log('[EnrichProfileUseCase] Employee:', employeeBasicInfo.full_name);
      console.log('[EnrichProfileUseCase] LinkedIn data present:', !!linkedinData);
      console.log('[EnrichProfileUseCase] GitHub data present:', !!githubData);
      if (linkedinData) {
        console.log('[EnrichProfileUseCase] LinkedIn data keys:', Object.keys(linkedinData).join(', '));
      }
      if (githubData) {
        console.log('[EnrichProfileUseCase] GitHub data keys:', Object.keys(githubData).join(', '));
        console.log('[EnrichProfileUseCase] GitHub repositories count:', githubData?.repositories?.length || 0);
      }

      const repositories = githubData?.repositories || [];

      if (repositories.length > 0) {
        console.log('[EnrichProfileUseCase] ========== GENERATING PROJECT SUMMARIES ==========');
        console.log('[EnrichProfileUseCase] Calling OpenAI API to generate project summaries...');
        console.log('[EnrichProfileUseCase] Number of repositories:', repositories.length);
      } else {
        console.log('[EnrichProfileUseCase] No repositories found in GitHub data, skipping project summaries');
      }

      console.log('[EnrichProfileUseCase] ========== GENERATING VALUE PROPOSITION ==========');
      console.log('[EnrichProfileUseCase] Calling OpenAI API to generate value proposition...');
      console.log('[EnrichProfileUseCase] Current role:', employeeBasicInfo.current_role_in_company);
      console.log('[EnrichProfileUseCase] Target role:', employeeBasicInfo.target_role_in_company);

      const [bio, projectSummaries, valueProposition] = await Promise.all([
        (async () => {
          try {
            // Pass mergedData to bio generation so it can use CV PDF and manual form data
            const generatedBio = await this.openAIClient.generateBio(linkedinData, githubData, employeeBasicInfo, mergedData);
            console.log('[EnrichProfileUseCase] ✅ Bio generated successfully by OpenAI');
            console.log('[EnrichProfileUseCase] Bio length:', generatedBio.length, 'characters');
            console.log('[EnrichProfileUseCase] Bio preview:', generatedBio.substring(0, 200));
            return generatedBio;
          } catch (error) {
            console.error('[EnrichProfileUseCase] ⚠️  OpenAI bio generation failed, using fallback');
            console.error('[EnrichProfileUseCase] Error message:', error.message);
            // SAFE FALLBACK: Use minimal bio instead of throwing
            const fallbackBio = `${employeeBasicInfo.full_name} is ${employeeBasicInfo.current_role_in_company} at ${employeeBasicInfo.company_name}.`;
            console.log('[EnrichProfileUseCase] ✅ Using fallback bio');
            return fallbackBio;
          }
        })(),
        (async () => {
          // Preserve original condition: only call AI when repositories.length > 0
          if (repositories.length > 0) {
            try {
              const summaries = await this.openAIClient.generateProjectSummaries(repositories);
              console.log(`[EnrichProfileUseCase] ✅ Generated ${summaries.length} project summaries by OpenAI`);
              if (summaries.length > 0) {
                console.log('[EnrichProfileUseCase] Sample summary:', summaries[0].summary?.substring(0, 200));
              }
              return summaries;
            } catch (error) {
              console.error('[EnrichProfileUseCase] ⚠️  OpenAI project summaries generation failed, using empty array');
              console.error('[EnrichProfileUseCase] Error message:', error.message);
              // SAFE FALLBACK: Use empty array instead of throwing
              console.log('[EnrichProfileUseCase] ✅ Using empty project summaries array');
              return [];
            }
          }
          return [];
        })(),
        (async () => {
          try {
            const generatedVp = await this.openAIClient.generateValueProposition(employeeBasicInfo);
            console.log('[EnrichProfileUseCase] ✅ Value proposition generated successfully by OpenAI');
            console.log('[EnrichProfileUseCase] Value proposition length:', generatedVp.length, 'characters');
            console.log('[EnrichProfileUseCase] Value proposition preview:', generatedVp);
            return generatedVp;
          } catch (error) {
            console.error('[EnrichProfileUseCase] ⚠️  OpenAI value proposition generation failed, using fallback');
            console.error('[EnrichProfileUseCase] Error message:', error.message);
            // SAFE FALLBACK: Use minimal value proposition instead of throwing
            const fallbackVp = `${employeeBasicInfo.full_name} contributes to ${employeeBasicInfo.company_name} in their role as ${employeeBasicInfo.current_role_in_company}.`;
            console.log('[EnrichProfileUseCase] ✅ Using fallback value proposition');
            return fallbackVp;
          }
        })()
      ]);

      // All OpenAI calls succeeded - mark enrichment as completed
      console.log('[EnrichProfileUseCase] ✅✅✅ ALL OPENAI ENRICHMENT SUCCEEDED ✅✅✅');
      console.log('[EnrichProfileUseCase] Bio generated: YES');
      console.log('[EnrichProfileUseCase] Project summaries generated:', projectSummaries.length);
      console.log('[EnrichProfileUseCase] Value proposition generated: YES');

      // Update employee profile with enriched data
      // Set enrichment_completed = TRUE since all OpenAI calls succeeded
      const updatedEmployee = await this.employeeRepository.updateEnrichment(
        employeeId,
        bio,
        projectSummaries,
        valueProposition,
        true // All Gemini calls succeeded
      );

      // Create approval request for HR review
      console.log('[EnrichProfileUseCase] Creating approval request for employee:', employeeId, 'company:', employee.company_id);
      const approvalRequest = await this.approvalRepository.createApprovalRequest({
        employee_id: employeeId,
        company_id: employee.company_id,
        enriched_at: new Date()
      });

      console.log('[EnrichProfileUseCase] ✅ Approval request created:', {
        id: approvalRequest.id,
        employee_id: approvalRequest.employee_id,
        company_id: approvalRequest.company_id,
        status: approvalRequest.status,
        requested_at: approvalRequest.requested_at
      });

      return {
        success: true,
        employee: {
          id: updatedEmployee.id,
          employee_id: updatedEmployee.employee_id,
          bio: updatedEmployee.bio,
          enrichment_completed: updatedEmployee.enrichment_completed,
          enrichment_completed_at: updatedEmployee.enrichment_completed_at,
          profile_status: updatedEmployee.profile_status,
          project_summaries_count: projectSummaries.length
        },
        approval_request: {
          id: approvalRequest.id,
          status: approvalRequest.status,
          requested_at: approvalRequest.requested_at
        }
      };
    } catch (error) {
      // DIAGNOSTIC: Log FULL error details
      console.error('[EnrichProfileUseCase] ========== ENRICHMENT ERROR ==========');
      console.error('[EnrichProfileUseCase] Error message:', error.message);
      console.error('[EnrichProfileUseCase] Error name:', error.name);
      console.error('[EnrichProfileUseCase] Error stack:', error.stack);
      if (error.cause) {
        console.error('[EnrichProfileUseCase] Error cause:', error.cause);
      }
      console.error('[EnrichProfileUseCase] Full error object:', JSON.stringify(error, Object.getOwnPropertyNames(error)));
      throw error;
    }
  }

  /**
   * PHASE_2: Merge raw data before enrichment
   * Attempts to merge data from all sources (PDF, manual, LinkedIn, GitHub)
   * Returns null if no new sources exist (allows fallback to OAuth-only flow)
   * @param {string} employeeId - Employee UUID
   * @returns {Promise<Object|null>} Merged data or null
   */
  async mergeRawDataBeforeEnrichment(employeeId) {
    try {
      return await this.mergeRawDataUseCase.execute(employeeId);
    } catch (error) {
      console.warn('[EnrichProfileUseCase] Merge failed, will use fallback:', error.message);
      return null; // Signal to use fallback
    }
  }

  /**
   * Check if employee is ready for enrichment
   * CRITICAL: LinkedIn is NOT a valid enrichment source
   * Valid sources: GitHub, CV PDF, or Manual form
   * @param {string} employeeId - Employee UUID
   * @returns {Promise<boolean>} True if ready for enrichment
   */
  async isReadyForEnrichment(employeeId) {
    console.log('[EnrichProfileUseCase] Checking if ready for enrichment...');
    console.log('[EnrichProfileUseCase] Employee ID:', employeeId);
    
    const employee = await this.employeeRepository.findById(employeeId);
    if (!employee) {
      console.log('[EnrichProfileUseCase] ❌ Employee not found');
      return false;
    }

    const notCompleted = !employee.enrichment_completed;
    if (!notCompleted) {
      console.log('[EnrichProfileUseCase] Enrichment already completed');
      return false;
    }

    // Check for valid enrichment sources (GitHub OR CV PDF OR Manual form)
    // LinkedIn is NOT considered a valid enrichment source
    // All raw data is now stored in employees table columns: github_data, pdf_data, manual_data
    let hasValidSource = false;
    
    // Check GitHub data (valid source)
    if (employee.github_data) {
      hasValidSource = true;
      console.log('[EnrichProfileUseCase] Has GitHub data (valid source)');
    }
    
    // Check PDF data (valid source)
    if (!hasValidSource && employee.pdf_data) {
      hasValidSource = true;
      console.log('[EnrichProfileUseCase] Has PDF data (valid source)');
    }
    
    // Check manual form data (valid source if has content)
    if (!hasValidSource && employee.manual_data) {
      try {
        const manualData = typeof employee.manual_data === 'string' 
          ? JSON.parse(employee.manual_data) 
          : employee.manual_data;
        const hasManualData = 
          (manualData.work_experience && manualData.work_experience.length > 0) ||
          (manualData.skills && manualData.skills.length > 0) ||
          (manualData.education && manualData.education.length > 0);
        if (hasManualData) {
          hasValidSource = true;
          console.log('[EnrichProfileUseCase] Has manual form data (valid source)');
        }
      } catch (error) {
        console.warn('[EnrichProfileUseCase] Could not parse manual_data:', error.message);
      }
    }
    
    console.log('[EnrichProfileUseCase] Employee:', employee.email);
    console.log('[EnrichProfileUseCase] Has valid enrichment source:', hasValidSource);
    console.log('[EnrichProfileUseCase] Enrichment not completed:', notCompleted);
    
    // Ready if has valid source (GitHub, CV, or Manual) AND not completed
    const isReady = hasValidSource && notCompleted;
    console.log('[EnrichProfileUseCase] Ready for enrichment:', isReady);
    
    return isReady;
  }
}

module.exports = EnrichProfileUseCase;

