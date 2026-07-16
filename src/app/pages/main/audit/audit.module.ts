import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { AuditPageRoutingModule } from './audit-routing.module';
import { AuditPage } from './audit.page';
import { SharedModule } from 'src/app/shared/shared-module';

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicModule,
    AuditPageRoutingModule,
    AuditPage,
    SharedModule
  ]
})
export class AuditPageModule { }