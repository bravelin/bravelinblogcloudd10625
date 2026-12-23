import { Hono, Context, Next } from "hono";
import { cors } from "hono/cors";
import { handleRest } from './rest';
import { JWT_EXPIRES_IN_SECONDS, md5Hex, signJwt, verifyJwt } from './auth';
// import { handleWx } from './wx';

export interface Env {
    DB: D1Database;
    SECRET: SecretsStoreSecret;
}

// # List all users
// GET /rest/users

// # Get filtered and sorted users
// GET /rest/users?age=25&sort_by=name&order=desc

// # Get paginated results
// GET /rest/users?limit=10&offset=20

// # Create a new user
// POST /rest/users
// { "name": "John", "age": 30 }

// # Update a user
// PATCH /rest/users/123
// { "age": 31 }

// # Delete a user
// DELETE /rest/users/123

export default {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
        const app = new Hono<{ Bindings: Env }>();

        // Apply CORS to all routes
        app.use('*', async (c, next) => {
            return cors()(c, next);
        })

        // Authentication middleware that verifies the JWT in the Authorization
        // header. Invalid or expired tokens are rejected with a 401.
        const authMiddleware = async (c: Context<{ Bindings: Env }>, next: Next) => {
            const authHeader = c.req.header('Authorization');
            if (!authHeader?.startsWith('Bearer ')) {
                return c.json({ error: 'Unauthorized' }, 401);
            }

            const token = authHeader.substring(7).trim();
            if (!token) {
                return c.json({ error: 'Unauthorized' }, 401);
            }

            try {
                const secret = await c.env.SECRET.get();
                const payload = await verifyJwt(token, secret);
                if (!payload) {
                    return c.json({ error: 'Unauthorized' }, 401);
                }
                return next();
            } catch {
                return c.json({ error: 'Unauthorized' }, 401);
            }
        };

        // Exchange a user name and password for a JWT valid for one hour.
        app.post('/login', async (c) => {
            let body: unknown;
            try {
                body = await c.req.json();
            } catch {
                return c.json({ error: 'Invalid JSON body' }, 400);
            }

            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                return c.json({ error: 'Invalid request body' }, 400);
            }

            const { name, password } = body as { name?: unknown; password?: unknown };
            if (
                typeof name !== 'string' || name.trim().length === 0 ||
                typeof password !== 'string' || password.length === 0
            ) {
                return c.json({ error: 'Name and password are required' }, 400);
            }

            try {
                const user = await c.env.DB.prepare(
                    'SELECT `id`, `name`, `password`, `avatar`, `desc` FROM `user` WHERE `name` = ? LIMIT 1',
                )
                    .bind(name.trim())
                    .first<{
                        id?: string | number;
                        name?: string;
                        password?: string;
                        avatar?: string | null;
                        desc?: string | null;
                    }>();

                if (!user || typeof user.password !== 'string') {
                    return c.json({ error: 'Invalid name or password' }, 401);
                }

                if (password.toLowerCase() !== user.password.trim().toLowerCase()) {
                    return c.json({ error: 'Invalid name or password' }, 401);
                }

                const secret = await c.env.SECRET.get();
                const token = await signJwt(name.trim(), secret, JWT_EXPIRES_IN_SECONDS);

                return c.json({
                    token,
                    tokenType: 'Bearer',
                    expiresIn: JWT_EXPIRES_IN_SECONDS,
                    id: user.id,
                    name: user.name,
                    avatar: user.avatar,
                    desc: user.desc
                });
            } catch {
                return c.json({ error: 'Login failed' }, 500);
            }
        });

        // CRUD REST endpoints made available to all of our tables
        app.all('/rest/*', authMiddleware, handleRest);

        // WX interface handle
        // app.post('/wx/login', handleWx);

        // Execute a raw SQL statement with parameters with this route
        app.post('/query', authMiddleware, async (c) => {
            try {
                const body = await c.req.json();
                const { query, params } = body;

                if (!query) {
                    return c.json({ error: 'Query is required' }, 400);
                }

                // Execute the query against D1 database
                const results = await env.DB.prepare(query)
                    .bind(...(params || []))
                    .all();

                return c.json(results);
            } catch (error: any) {
                return c.json({ error: error.message }, 500);
            }
        });
        return app.fetch(request, env, ctx);
    }
} satisfies ExportedHandler<Env>;
