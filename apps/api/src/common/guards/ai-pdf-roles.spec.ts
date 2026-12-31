import { AiController } from '../../ai/ai.controller';
import { PdfToolsController } from '../../pdf-tools/pdf-tools.controller';
import { ROLES_KEY } from '../decorators/roles.decorator';

describe('IA y herramientas PDF exigen Auditor o superior', () => {
  it.each([AiController, PdfToolsController])('%p declara el rol en la clase', (controlador) => {
    expect(Reflect.getMetadata(ROLES_KEY, controlador)).toContain('AUDITOR');
  });
});
