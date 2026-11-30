/**
 * Phase 31 sanitized peer envelopes (characterization fixtures).
 * Synthetic data only — no production secrets or live IDs required.
 */

const ASSESSMENT_FETCH_POLICY = {
  requester_service: 'assessment-service',
  payload: {
    action: 'fetch-policy',
    exam_type: 'postcourse',
    user_id: null,
    course_id: null,
    route: {
      destination: 'directory',
      strict: true
    }
  },
  response: {
    answer: ''
  }
};

const COURSE_BUILDER_SUBMIT_FEEDBACK = {
  requester_service: 'course-builder-service',
  payload: {
    feedback: {
      rating: 5,
      comment: 'Synthetic feedback',
      submitted_at: '2026-11-30T12:00:00.000Z'
    },
    course_id: '11111111-1111-1111-1111-111111111111',
    course_name: 'Synthetic course',
    employee_id: '22222222-2222-2222-2222-222222222222',
    action: 'submit_feedback',
    description: 'Submit learner feedback about a course including rating and comments'
  },
  response: {}
};

const CONTENT_STUDIO_POST_PUBLISH = {
  requester_service: 'content-studio',
  payload: {
    trainer_id: 'trainer-synthetic-001',
    course_id: '33333333-3333-3333-3333-333333333333',
    status: 'archived'
  },
  response: {}
};

const LEARNING_ANALYTICS_BATCH = {
  requester_service: 'LearningAnalytics',
  payload: {
    type: 'batch',
    cursor: null
  },
  response: {
    companies: []
  }
};

const LEARNING_ANALYTICS_ON_DEMAND = {
  requester_service: 'LearningAnalytics',
  payload: {
    type: 'on-demand',
    company_id: '44444444-4444-4444-4444-444444444444'
  },
  response: {
    company_id: '',
    company_name: '',
    hierarchy: []
  }
};

const MANAGEMENT_REPORTING = {
  requester_service: 'managementreporting',
  payload: {
    company_id: null
  },
  response: {
    companies: []
  }
};

const SKILLS_ENGINE_CAREER_PATH = {
  requester_service: 'skills-engine-service',
  payload: {
    action: 'update career path competencies',
    user_id: '55555555-5555-5555-5555-555555555555',
    career_path_competencies: []
  },
  response: {
    success: false
  }
};

const SKILLS_ENGINE_UPDATE_PROFILE = {
  requester_service: 'skills-engine-service',
  payload: {
    action: 'Update user profile',
    user_id: '55555555-5555-5555-5555-555555555555',
    competencies: []
  },
  response: {
    success: false
  }
};

/** Representative dynamic request used for prompt size fixtures */
const PROMPT_SAMPLE_REQUEST = {
  requester_service: 'assessment-service',
  payload: {
    action: 'fetch-policy',
    exam_type: 'postcourse',
    user_id: null,
    course_id: null,
    company_id: '44444444-4444-4444-4444-444444444444',
    route: { destination: 'directory', strict: true }
  },
  response: {
    answer: '',
    passing_grade: null,
    max_attempts: null
  }
};

module.exports = {
  ASSESSMENT_FETCH_POLICY,
  COURSE_BUILDER_SUBMIT_FEEDBACK,
  CONTENT_STUDIO_POST_PUBLISH,
  LEARNING_ANALYTICS_BATCH,
  LEARNING_ANALYTICS_ON_DEMAND,
  MANAGEMENT_REPORTING,
  SKILLS_ENGINE_CAREER_PATH,
  SKILLS_ENGINE_UPDATE_PROFILE,
  PROMPT_SAMPLE_REQUEST
};
