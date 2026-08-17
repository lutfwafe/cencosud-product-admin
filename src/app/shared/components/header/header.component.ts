import { Component, inject, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { Utils } from 'src/app/services/utils';

@Component({
  selector: 'app-header',
  templateUrl: './header.component.html',
  styleUrls: ['./header.component.scss'],
  standalone: true,
  imports: [
    IonicModule,
    CommonModule
  ]
})
export class HeaderComponent {

  @Input() title!: string;
  @Input() backButton!: string;
  @Input() isModal!: boolean;

  utilsSvc = inject(Utils);


  user() {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  userInitial() {
    const user = this.user();
    return String(user?.name || user?.email || 'DS').trim().charAt(0).toUpperCase();
  }

  dismissModal() {
    this.utilsSvc.dismissModal();
  }

}
