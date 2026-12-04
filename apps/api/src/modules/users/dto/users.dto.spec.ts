import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DocumentType, UserRole } from '@iwana/shared';
import {
  AdminChangeUserLoginEmailDto,
  ChangeUserLoginEmailDto,
  CreateUserDto,
  ResetPasswordDto,
  UpdateProfileDto,
  UpdateUserDto,
} from './user.dto';

describe('Users DTO validation', () => {
  describe('CreateUserDto', () => {
    it('valida email requerido', async () => {
      const dto = plainToInstance(CreateUserDto, { role: UserRole.NOC });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'email')).toBe(true);
    });

    it('rechaza password menor a 10 caracteres', async () => {
      const dto = plainToInstance(CreateUserDto, {
        email: 'usuario@empresa.com',
        role: UserRole.NOC,
        password: 'short',
      });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'password')).toBe(true);
    });

    it('acepta phone en formato E.164', async () => {
      const dto = plainToInstance(CreateUserDto, {
        email: 'usuario@empresa.com',
        role: UserRole.NOC,
        phone: '+573001234567',
        documentType: DocumentType.CC,
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rechaza phone sin formato E.164', async () => {
      const dto = plainToInstance(CreateUserDto, {
        email: 'usuario@empresa.com',
        role: UserRole.NOC,
        phone: '3001234567',
      });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'phone')).toBe(true);
    });
  });

  describe('ResetPasswordDto', () => {
    it('acepta body vacio', async () => {
      const dto = plainToInstance(ResetPasswordDto, {});
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rechaza password menor a 10 caracteres', async () => {
      const dto = plainToInstance(ResetPasswordDto, { password: 'short' });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'password')).toBe(true);
    });
  });

  describe('AdminChangeUserLoginEmailDto', () => {
    it('acepta email válido sin contraseña actual', async () => {
      const dto = plainToInstance(AdminChangeUserLoginEmailDto, {
        email: 'nuevo.acceso@empresa.com',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rechaza email inválido', async () => {
      const dto = plainToInstance(AdminChangeUserLoginEmailDto, { email: 'correo-invalido' });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'email')).toBe(true);
    });
  });

  describe('UpdateProfileDto', () => {
    it('acepta body vacio', async () => {
      const dto = plainToInstance(UpdateProfileDto, {});
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rechaza documentNumber mayor a 30 caracteres', async () => {
      const dto = plainToInstance(UpdateProfileDto, { documentNumber: '1'.repeat(31) });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'documentNumber')).toBe(true);
    });

    it('rechaza avatarUrl invalida', async () => {
      const dto = plainToInstance(UpdateProfileDto, { avatarUrl: 'no-es-url' });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'avatarUrl')).toBe(true);
    });

    it.each(['javascript:alert(1)', 'data:text/html;base64,AAAA', 'ftp://host.test/a.png'])(
      'SEC7-02: rechaza avatarUrl con esquema %s',
      async (avatarUrl) => {
        const dto = plainToInstance(UpdateProfileDto, { avatarUrl });
        const errors = await validate(dto);
        expect(errors.some((error) => error.property === 'avatarUrl')).toBe(true);
      },
    );

    it('acepta avatarUrl https', async () => {
      const dto = plainToInstance(UpdateProfileDto, { avatarUrl: 'https://cdn.test/a.png' });
      expect(await validate(dto)).toHaveLength(0);
    });
  });

  describe('UpdateUserDto / UpdateProfileDto (H-10 consolidacion)', () => {
    it('rechaza phone mayor a 20 caracteres en UpdateUserDto', async () => {
      const dto = plainToInstance(UpdateUserDto, {
        phone: `+${'1'.repeat(20)}`,
      });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'phone')).toBe(true);
    });

    it('rechaza phone mayor a 20 caracteres en UpdateProfileDto', async () => {
      const dto = plainToInstance(UpdateProfileDto, {
        phone: `+${'1'.repeat(20)}`,
      });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'phone')).toBe(true);
    });
  });

  describe('UpdateProfileDto phone nullable (C-1, Ola 2)', () => {
    it('admite phone:null como borrado', async () => {
      const dto = plainToInstance(UpdateProfileDto, { phone: null });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('admite phone valido en E.164', async () => {
      const dto = plainToInstance(UpdateProfileDto, { phone: '+573001234567' });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rechaza phone con formato invalido y prefijo desnudo', async () => {
      for (const phone of ['no-es-telefono', '+57', '3001234567']) {
        const dto = plainToInstance(UpdateProfileDto, { phone });
        const errors = await validate(dto);
        expect(errors.some((error) => error.property === 'phone')).toBe(true);
      }
    });
  });

  describe('Politica de contrasenas en servidor (Paso 7, Ola 2)', () => {
    it('CreateUserDto rechaza password sin complejidad', async () => {
      for (const password of ['minusculas1!', 'MAYUSCULAS1!', 'SinDigito!x', 'SinEspecial1x']) {
        const dto = plainToInstance(CreateUserDto, {
          email: 'usuario@empresa.com',
          role: UserRole.NOC,
          password,
        });
        const errors = await validate(dto);
        expect(errors.some((error) => error.property === 'password')).toBe(true);
      }
    });

    it('CreateUserDto acepta password con min 10 + complejidad', async () => {
      const dto = plainToInstance(CreateUserDto, {
        email: 'usuario@empresa.com',
        role: UserRole.NOC,
        password: 'Segura1!xY',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('ChangeUserLoginEmailDto acepta currentPassword corta (solo se verifica)', async () => {
      const dto = plainToInstance(ChangeUserLoginEmailDto, {
        email: 'nuevo@empresa.com',
        currentPassword: 'corta',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });
  });
});
