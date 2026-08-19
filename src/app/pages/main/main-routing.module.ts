import { NgModule } from '@angular/core';
import { Routes, RouterModule } from '@angular/router';
import { MainPage } from './main.page';
import { AdminGuard } from 'src/app/guards/admin-guard';
import { AppGuard } from 'src/app/guards/app-guard';

const routes: Routes = [
  {
    path: '',
    component: MainPage,
    canActivateChild: [AppGuard],
    // Con las páginas dentro de 'children', obligamos a Angular a mostrarlas DENTRO del menú lateral
    children: [
      {
        path: '',
        redirectTo: 'home',
        pathMatch: 'full'
      },
      {
        path: 'home',
        loadChildren: () => import('./home/home.module').then(m => m.HomePageModule)
      },
      {
        path: 'profile',
        loadChildren: () => import('./profile/profile.module').then(m => m.ProfilePageModule)
      },
      {
        path: 'history',
        loadChildren: () => import('./history/history.module').then(m => m.HistoryPageModule)
      },
      {
        path: 'replenishment',
        loadChildren: () => import('./replenishment/replenishment.module').then(m => m.ReplenishmentPageModule)
      },
      // 👇 MOVIDA AQUÍ: Ahora la Auditoría mantendrá el menú lateral del Darkstore
      {
        path: 'audit',
        loadChildren: () => import('./audit/audit.module').then(m => m.AuditPageModule)
      },
      {
        path: 'pedidos',
        loadChildren: () => import('./pedidos/pedidos.module').then(m => m.PedidosPageModule)
      }
    ]
  },
  {
    path: 'admin-dashboard',
    loadChildren: () => import('./admin-dashboard/admin-dashboard.module').then(m => m.AdminDashboardPageModule),
    canActivate: [AdminGuard]
  }

];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class MainPageRoutingModule { }
