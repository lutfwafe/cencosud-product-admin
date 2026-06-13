import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HeaderComponent } from './components/header/header.component';
import { CustomInputComponent } from './components/custom-input/custom-input.component';
import { LogoComponent } from './components/logo/logo.component';
import { IonicModule } from '@ionic/angular';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { AddUpdateProductComponent } from './components/add-update-product/add-update-product.component';

// 👇 1. IMPORTAMOS EL NUEVO COMPONENTE DE GESTIÓN DE STOCK
import { ManageStockComponent } from './components/manage-stock/manage-stock.component';

@NgModule({
  declarations: [], // <-- ¡Esto se mantiene vacío para componentes Standalone!
  exports: [
    HeaderComponent,
    CustomInputComponent,
    LogoComponent,
    AddUpdateProductComponent,
    // 👇 2. EXPORTAMOS EL COMPONENTE PARA QUE OTRAS PÁGINAS (COMO EL HOME) LO PUEDAN USAR
    ManageStockComponent
  ],
  imports: [
    CommonModule,
    IonicModule,
    ReactiveFormsModule,
    FormsModule,
    HeaderComponent,
    CustomInputComponent,
    LogoComponent,
    AddUpdateProductComponent,
    // 👇 3. IMPORTAMOS EL COMPONENTE DENTRO DEL MÓDULO COMPARTIDO
    ManageStockComponent
  ]
})
export class SharedModule { }