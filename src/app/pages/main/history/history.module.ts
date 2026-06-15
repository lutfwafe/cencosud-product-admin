import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { HistoryPageRoutingModule } from './history-routing.module';
import { HistoryPage } from './history.page';
import { SharedModule } from 'src/app/shared/shared-module';

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicModule,
    HistoryPageRoutingModule,
    HistoryPage, // <-- Al ser standalone, se importa aquí directamente
    SharedModule // <-- Habilita <app-header>
  ],
  declarations: [] // <-- Queda vacío para evitar conflictos de declaración
})
export class HistoryPageModule { }