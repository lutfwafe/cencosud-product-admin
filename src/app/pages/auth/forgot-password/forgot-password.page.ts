import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular'; // <-- Importante

@Component({
  selector: 'app-forgot-password',
  templateUrl: './forgot-password.page.html',
  styleUrls: ['./forgot-password.page.scss'],
  standalone: true,
  // 👇 Agrega este arreglo de imports aquí 👇
  imports: [
    IonicModule,
    CommonModule,
    FormsModule
  ]
})
export class ForgotPasswordPage implements OnInit {
  constructor() { }

  ngOnInit() { }
}
