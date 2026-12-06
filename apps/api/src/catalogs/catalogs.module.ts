import { Module } from '@nestjs/common';
import { CatalogsService } from './catalogs.service';
import { CatalogsController } from './catalogs.controller';
import { StaffCatalogsService } from './staff-catalogs.service';
import { StaffCatalogsController } from './staff-catalogs.controller';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [CatalogsController, StaffCatalogsController],
  providers: [CatalogsService, StaffCatalogsService],
  exports: [CatalogsService, StaffCatalogsService],
})
export class CatalogsModule {}
