import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { SharedModule } from 'src/app/shared/shared-module';
import { ReplenishmentPageRoutingModule } from './replenishment-routing.module';
import { ReplenishmentPage } from './replenishment.page';

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicModule,
    SharedModule,
    ReplenishmentPageRoutingModule,
    ReplenishmentPage
  ]
})
export class ReplenishmentPageModule {}
