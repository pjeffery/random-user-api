import { Router } from 'express';
import { userFields } from '../../../../packages/generator/index.js';

export function openapiRouter() {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'Random User API',
        version: '1.0.0',
        description:
          'Generate synthetic identities for software development and testing. ' +
          'No external resources are provisioned.'
      },
      servers: [{ url: '/' }],
      paths: {
        '/api/v1/public/generate': {
          post: {
            operationId: 'generatePublicUser',
            summary: 'Generate one synthetic identity',
            description:
              'Anonymous single-identity generation. Subject to ' +
              'configured public availability and client/global quotas. ' +
              'Query parameters and additional body properties are not accepted.',
            security: [],
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['country'],
                    properties: {
                      country: {
                        type: 'string',
                        enum: ['AU', 'GB', 'US']
                      }
                    }
                  }
                }
              }
            },
            responses: {
              '200': {
                description: 'One synthetic identity',
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      required: ['count', 'country', 'results'],
                      properties: {
                        count: { type: 'integer', const: 1 },
                        country: {
                          type: 'string',
                          enum: ['AU', 'GB', 'US']
                        },
                        results: {
                          type: 'array',
                          minItems: 1,
                          maxItems: 1,
                          items: {
                            $ref: '#/components/schemas/User'
                          }
                        }
                      }
                    }
                  }
                }
              },
              '400': {
                description: 'Invalid generation parameters or JSON'
              },
              '403': {
                description: 'Browser origin rejected'
              },
              '413': {
                description: 'Request body exceeds permitted size'
              },
              '429': {
                description: 'Public generation quota exceeded',
                headers: {
                  'Retry-After': {
                    description: 'Seconds until the applicable quota resets',
                    schema: { type: 'integer', minimum: 1 }
                  }
                }
              },
              '503': {
                description: 'Public generation disabled or unavailable'
              }
            }
          }
        },
        '/api/v1/users': {
          get: {
            operationId: 'generateUsers',
            summary: 'Generate synthetic users',
            security: [{ bearerAuth: [] }],
            parameters: [
              {
                name: 'country',
                in: 'query',
                description: 'Defaults to the configured service locale.',
                schema: {
                  type: 'string',
                  enum: ['AU', 'GB', 'US']
                }
              },
              {
                name: 'count',
                in: 'query',
                description:
                  'Defaults to the service setting. Subject to the configured batch limit.',
                schema: {
                  type: 'integer',
                  minimum: 1,
                  maximum: 100
                }
              },
              {
                name: 'seed',
                in: 'query',
                description:
                  'Reproduce a dataset using the same generator version and parameters.',
                schema: {
                  type: 'integer',
                  minimum: 0,
                  maximum: 2147483647
                }
              },
              {
                name: 'fields',
                in: 'query',
                description:
                  'Comma-separated field names. Available fields: ' +
                  userFields.join(', '),
                schema: { type: 'string' }
              },
              {
                name: 'format',
                in: 'query',
                schema: {
                  type: 'string',
                  enum: ['json', 'csv'],
                  default: 'json'
                }
              }
            ],
            responses: {
              '200': {
                description: 'Generated synthetic identities',
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      required: ['count', 'country', 'seed', 'results'],
                      properties: {
                        count: { type: 'integer' },
                        country: {
                          type: 'string',
                          enum: ['AU', 'GB', 'US']
                        },
                        seed: { type: ['integer', 'null'] },
                        results: {
                          type: 'array',
                          items: {
                            $ref: '#/components/schemas/User'
                          }
                        }
                      }
                    }
                  },
                  'text/csv': {
                    schema: { type: 'string' }
                  }
                }
              },
              '400': { description: 'Invalid generation parameters' },
              '401': { description: 'Missing or invalid API token' },
              '429': { description: 'Token quota exhausted' }
            }
          }
        },
        '/health/live': {
          get: {
            operationId: 'liveness',
            responses: {
              '200': { description: 'Service running' }
            }
          }
        },
        '/health/ready': {
          get: {
            operationId: 'readiness',
            responses: {
              '200': { description: 'Service ready' },
              '503': { description: 'Service unavailable' }
            }
          }
        }
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer'
          }
        },
        schemas: {
          User: {
            type: 'object',
            additionalProperties: false,
            description:
              'Synthetic identity. Fields may be omitted when field selection is used.',
            properties: {
              id: { type: 'string', format: 'uuid' },
              firstName: { type: 'string' },
              middleName: { type: 'string' },
              lastName: { type: 'string' },
              displayName: { type: 'string' },
              username: { type: 'string' },
              email: { type: 'string', format: 'email' },
              dateOfBirth: { type: 'string', format: 'date' },
              age: { type: 'integer', minimum: 18, maximum: 80 },
              nationality: { type: 'string' },
              phone: { type: 'string' },
              website: { type: 'string', format: 'uri' },
              password: { type: 'string' },
              synthetic: { type: 'boolean', const: true },
              address: {
                type: 'object',
                properties: {
                  street: { type: 'string' },
                  city: { type: 'string' },
                  state: { type: 'string' },
                  postcode: { type: 'string' },
                  country: { type: 'string' }
                }
              }
            }
          }
        }
      }
    });
  });

  return router;
}
