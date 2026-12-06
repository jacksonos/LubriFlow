import { createApp } from './app.js';
import { ConfigService } from './config/config.service.js';

const app = await createApp();
app.enableShutdownHooks();
await app.listen(app.get(ConfigService).get('PORT'));
